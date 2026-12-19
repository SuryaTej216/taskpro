/**
 * TaskForge - Task Hierarchy View
 *
 * Visualises work as a tree:  Project → Epic → Task → Subtask (any depth via parentId)
 *
 * Features:
 * - Two layouts from the same markup: vertical "Tree" outline and top-down "Chart" (org chart)
 * - Cards coloured by task status (accent rail, tint, glow) with a live legend
 * - Full inline status control on every card: done check, status dropdown, one-click advance,
 *   branch-wide status update (task + all descendants / whole epic), right-click context menu
 * - Roll-up progress on parents (segmented status distribution + % done)
 * - Search + status filter chips (ancestors of matches stay visible as dimmed context)
 * - Expand / collapse per node, expand all / collapse all, chart zoom + drag-to-pan
 */

const HierarchyView = {
  layout: 'tree',          // 'tree' | 'chart'
  collapsed: new Set(),    // node keys collapsed by the user
  search: '',
  statusFilter: new Set(), // empty = all statuses
  filtersOpen: false,
  zoom: 1,
  _hasCentered: false,
  _resizeObserver: null,
  _resizeHandler: null,
  _outsideFilterHandler: null,
  _filterEscHandler: null,
  _lastSvgSignature: '',
  _svgRaf: null,

  TYPE_ICON: {
    bug: 'fa-circle-dot',
    story: 'fa-bookmark',
    epic: 'fa-bolt',
    subtask: 'fa-network-wired',
    improvement: 'fa-arrow-up-right-dots'
  },
  PRIORITY_ICON: {
    critical: 'fa-solid fa-angles-up',
    highest: 'fa-solid fa-angles-up',
    high: 'fa-solid fa-angle-up',
    medium: 'fa-solid fa-equals',
    low: 'fa-solid fa-angle-down',
    lowest: 'fa-solid fa-angles-down'
  },

  // -------------------------------------------------------------
  // DATA
  // -------------------------------------------------------------

  getScopedTasks() {
    return AppState.tasks.filter(t =>
      !t.archived && (!AppState.selectedProjectId || t.projectId === AppState.selectedProjectId)
    );
  },

  sortTasks(a, b) {
    const order = StatusControl.ORDER;
    const sa = order.indexOf(a.status), sb = order.indexOf(b.status);
    if (sa !== sb) return sa - sb;
    return (a.key || '').localeCompare(b.key || '', undefined, { numeric: true });
  },

  /** Builds the full (unfiltered) node tree */
  buildTree(tasks) {
    const byId = new Map(tasks.map(t => [t.id, t]));
    const childrenOf = new Map();
    const roots = [];

    tasks.forEach(t => {
      if (t.parentId && byId.has(t.parentId) && t.parentId !== t.id) {
        if (!childrenOf.has(t.parentId)) childrenOf.set(t.parentId, []);
        childrenOf.get(t.parentId).push(t);
      } else {
        roots.push(t);
      }
    });

    const visiting = new Set();
    const taskNode = (task) => {
      visiting.add(task.id);
      const kids = (childrenOf.get(task.id) || [])
        .filter(c => !visiting.has(c.id)) // guard against cycles
        .sort((a, b) => this.sortTasks(a, b))
        .map(taskNode);
      visiting.delete(task.id);
      return { kind: 'task', key: `t:${task.id}`, task, children: kids };
    };

    const projects = AppState.selectedProjectId
      ? AppState.projects.filter(p => p.id === AppState.selectedProjectId)
      : AppState.projects;

    return projects.map(project => {
      const projRoots = roots.filter(t => t.projectId === project.id).sort((a, b) => this.sortTasks(a, b));
      const epics = (AppState.epics || []).filter(e => e.projectId === project.id);
      const epicIds = new Set(epics.map(e => e.id));

      const epicNodes = epics.map(epic => ({
        kind: 'epic',
        key: `e:${epic.id}`,
        epic,
        project,
        children: projRoots.filter(t => t.epicId === epic.id).map(taskNode)
      })).filter(n => n.children.length > 0);

      const loose = projRoots.filter(t => !t.epicId || !epicIds.has(t.epicId)).map(taskNode);
      const children = [...epicNodes];
      if (loose.length) {
        if (epicNodes.length) {
          children.push({ kind: 'group', key: `g:${project.id}`, project, label: 'No epic', children: loose });
        } else {
          children.push(...loose);
        }
      }

      return { kind: 'project', key: `p:${project.id}`, project, children };
    });
  },

  /** All task objects within (and including) a node */
  collectTasks(node, out = []) {
    if (node.task) out.push(node.task);
    node.children.forEach(c => this.collectTasks(c, out));
    return out;
  },

  hasActiveFilters() {
    return !!(this.search.trim() || this.statusFilter.size);
  },

  taskMatches(task) {
    if (this.statusFilter.size && !this.statusFilter.has(task.status)) return false;
    const q = this.search.trim();
    if (q && !Utils.fuzzyMatch(q, `${task.key} ${task.title} ${(task.labels || []).join(' ')}`)) return false;
    return true;
  },

  /**
   * Returns a filtered copy of the tree; each node gets `match` (true when it matches itself)
   * Ancestors of matches are kept for context.
   */
  filterTree(nodes) {
    if (!this.hasActiveFilters()) {
      const mark = (n) => ({ ...n, match: true, children: n.children.map(mark) });
      return nodes.map(mark);
    }
    const walk = (n) => {
      const kids = n.children.map(walk).filter(Boolean);
      const selfMatch = n.kind === 'task' ? this.taskMatches(n.task) : false;
      if (!selfMatch && !kids.length) return null;
      return { ...n, match: selfMatch, children: kids };
    };
    return nodes.map(walk).filter(Boolean);
  },

  stats(tasks) {
    const counts = {};
    StatusControl.ORDER.forEach(s => { counts[s] = 0; });
    tasks.forEach(t => { counts[t.status] = (counts[t.status] || 0) + 1; });
    const total = tasks.length;
    const done = counts.done || 0;
    const active = total - (counts.cancelled || 0);
    return { counts, total, done, pct: active ? Math.round((done / active) * 100) : 0 };
  },

  // -------------------------------------------------------------
  // RENDER
  // -------------------------------------------------------------

  render(container) {
    if (!container) return;
    const esc = Utils.escapeHTML;

    const tasks = this.getScopedTasks();
    const fullTree = this.buildTree(tasks);
    const tree = this.filterTree(fullTree);
    const st = this.stats(tasks);
    const maxDepth = this.depthOf(tree);
    const scopeProject = AppState.selectedProjectId ? AppState.projects.find(p => p.id === AppState.selectedProjectId) : null;
    const visibleCount = tree.reduce((n, node) => n + this.collectTasks(node).length, 0);
    const hasFilters = this.hasActiveFilters();
    const activeFilterCount = (this.search.trim() ? 1 : 0) + this.statusFilter.size;

    const today = new Date(); today.setHours(0, 0, 0, 0);
    const overdueCount = tasks.filter(t => t.dueDate && t.status !== 'done' && t.status !== 'cancelled' && new Date(t.dueDate) < today).length;
    const blockedCount = st.counts.blocked || 0;
    const inProgressCount = (st.counts.inprogress || 0) + (st.counts.inreview || 0);
    const attentionCount = blockedCount + overdueCount;

    container.innerHTML = `
      <div class="view-page planner-page hier-page flex flex-col gap-4" id="hierarchy-page">
        <!-- Executive Header Bar -->
        <header class="hier-top-bar flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border)]" aria-label="Task Hierarchy controls">
          <div class="hier-top-title flex items-center gap-3 min-w-0">
            <div class="w-10 h-10 rounded-lg bg-[var(--sap-band-blue)] border border-[var(--sap-primary)]/20 text-[var(--sap-primary)] flex items-center justify-center shrink-0">
              <i class="fa-solid fa-sitemap text-base"></i>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h1 class="m-0 text-xl font-semibold tracking-tight text-[var(--sap-ink)] leading-tight whitespace-nowrap">Task Hierarchy</h1>
                ${scopeProject ? `
                  <span class="hier-scope-badge inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[var(--sap-band-blue)] border border-[var(--sap-primary)]/25 text-[var(--sap-primary)] text-xs font-medium">
                    <span class="hier-proj-dot w-2 h-2 rounded-sm shrink-0" style="background: ${scopeProject.color || '#0057d2'};"></span>
                    ${esc(scopeProject.name)}
                  </span>` : ''}
              </div>
              <p class="m-0 mt-0.5 text-xs text-[var(--sap-ink-meta)] flex items-center gap-1.5 whitespace-nowrap">
                <span>Project</span>
                <i class="fa-solid fa-chevron-right text-[9px] opacity-60"></i>
                <span>Epic</span>
                <i class="fa-solid fa-chevron-right text-[9px] opacity-60"></i>
                <span>Task</span>
                <i class="fa-solid fa-chevron-right text-[9px] opacity-60"></i>
                <span>Subtask</span>
              </p>
            </div>
          </div>

          <div class="hier-top-right ml-auto flex items-center justify-end gap-2 flex-wrap">
            <div class="hier-toolbar-actions flex items-center gap-1.5">
              <button type="button" id="hier-expand-all"
                class="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--sap-canvas)] text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:border-[var(--sap-hairline)] hover:text-[var(--sap-ink)] text-xs font-medium cursor-pointer transition-colors"
                data-hier-action="expand-all" title="Expand all branches">
                <i class="fa-solid fa-angles-down text-[11px] opacity-75"></i>
                <span class="hidden sm:inline">Expand</span>
              </button>
              <button type="button" id="hier-collapse-all"
                class="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--sap-canvas)] text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:border-[var(--sap-hairline)] hover:text-[var(--sap-ink)] text-xs font-medium cursor-pointer transition-colors"
                data-hier-action="collapse-all" title="Collapse all branches">
                <i class="fa-solid fa-angles-up text-[11px] opacity-75"></i>
                <span class="hidden sm:inline">Collapse</span>
              </button>
              ${this.layout === 'chart' ? `
                <div class="hier-zoom inline-flex items-center h-8 rounded-lg border border-[var(--border)] bg-[var(--sap-canvas)] overflow-hidden" role="group" aria-label="Zoom">
                  <button type="button" id="hier-zoom-out" class="hier-zoom-btn w-8 h-8 grid place-items-center bg-transparent border-0 text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] cursor-pointer transition-colors" data-hier-action="zoom" data-delta="-0.1" title="Zoom out"><i class="fa-solid fa-minus text-[11px]"></i></button>
                  <button type="button" id="hier-zoom-reset" class="hier-zoom-btn hier-zoom-value w-12 h-8 grid place-items-center bg-transparent border-x border-[var(--border)] text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] text-xs font-medium tabular-nums cursor-pointer transition-colors" data-hier-action="zoom-reset" title="Reset zoom">${Math.round(this.zoom * 100)}%</button>
                  <button type="button" id="hier-zoom-in" class="hier-zoom-btn w-8 h-8 grid place-items-center bg-transparent border-0 text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] cursor-pointer transition-colors" data-hier-action="zoom" data-delta="0.1" title="Zoom in"><i class="fa-solid fa-plus text-[11px]"></i></button>
                </div>` : ''}
            </div>

            <span class="hier-bar-divider w-px h-5 bg-[var(--border)] mx-0.5 hidden sm:inline-block" aria-hidden="true"></span>

            ${hasFilters ? `
              <button type="button" id="hier-clear-filters-inline"
                class="hier-inline-clear inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-[var(--sap-primary)]/30 bg-[var(--sap-band-blue)] text-[var(--sap-primary)] hover:bg-[var(--sap-primary)] hover:text-white text-xs font-medium cursor-pointer transition-colors"
                data-hier-action="clear-filters" title="Clear active filters">
                <i class="fa-solid fa-filter-circle-xmark text-[11px]"></i> Clear
              </button>
            ` : ''}

            <div class="hier-filter-trigger-wrap relative inline-flex items-center">
              <button type="button" id="hier-toggle-filters"
                class="hier-filter-btn ${this.filtersOpen ? 'is-open' : ''} ${hasFilters || scopeProject ? 'has-active' : ''} inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${this.filtersOpen || hasFilters || scopeProject ? 'bg-[var(--sap-band-blue)] border-[var(--sap-primary)] text-[var(--sap-primary)]' : 'bg-[var(--sap-canvas)] border-[var(--border)] text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:border-[var(--sap-hairline)]'}"
                data-hier-action="toggle-filters" aria-expanded="${this.filtersOpen}" aria-haspopup="dialog" title="Filter hierarchy">
                <i class="fa-solid fa-sliders text-[11px]"></i>
                <span>Filters</span>
                ${activeFilterCount > 0 ? `<span class="hier-filter-badge inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded bg-[var(--sap-primary)] text-white text-[10px] font-semibold tabular-nums">${activeFilterCount}</span>` : ''}
                ${scopeProject ? `<span class="hier-filter-scope-dot w-2 h-2 rounded-sm shrink-0" style="background: ${scopeProject.color || '#0057d2'};" title="Scoped to ${esc(scopeProject.name)}"></span>` : ''}
                <i class="fa-solid ${this.filtersOpen ? 'fa-chevron-up' : 'fa-chevron-down'} hier-filter-chevron text-[10px] opacity-75"></i>
              </button>

              ${this.filtersOpen ? `
                <div class="hier-filter-popover absolute top-[calc(100%+8px)] right-0 w-[min(420px,calc(100vw-32px))] bg-[var(--sap-canvas)] border border-[var(--sap-hairline)] rounded-xl z-[60] overflow-hidden" id="hier-filter-popover" role="dialog" aria-label="Hierarchy filters">
                  <div class="hier-filter-popover-header flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <span class="hier-filter-popover-title inline-flex items-center gap-2 text-xs font-semibold text-white uppercase tracking-wide"><i class="fa-solid fa-sliders"></i> Filter Hierarchy</span>
                    <div class="hier-filter-popover-head-actions inline-flex items-center gap-1.5">
                      ${hasFilters ? `<button type="button" id="hier-clear-filters" class="hier-popover-clear h-6 px-2 rounded text-[11px] font-medium cursor-pointer" data-hier-action="clear-filters">Clear all</button>` : ''}
                      <button type="button" class="hier-popover-close w-6 h-6 grid place-items-center rounded bg-transparent border-0 cursor-pointer" data-hier-action="close-filters" title="Close filters" aria-label="Close filters"><i class="fa-solid fa-xmark text-xs"></i></button>
                    </div>
                  </div>
                  <div class="hier-filter-popover-body flex flex-col gap-3.5 p-3.5 max-h-[min(70vh,460px)] overflow-y-auto">
                    <div class="hier-filter-group flex flex-col gap-1.5">
                      <label class="hier-filter-label text-[11px] font-semibold uppercase tracking-wider text-[var(--sap-ink-meta)]" for="hier-search-input">Search</label>
                      <label class="hier-search flex items-center gap-2 h-9 w-full px-3 bg-[var(--sap-chrome)] border border-[var(--border)] rounded-lg text-[var(--sap-ink-meta)] focus-within:border-[var(--sap-primary)] focus-within:bg-[var(--sap-canvas)] transition-colors">
                        <i class="fa-solid fa-magnifying-glass text-xs opacity-75" aria-hidden="true"></i>
                        <input type="search" id="hier-search-input" class="w-full border-0 outline-none bg-transparent text-[var(--sap-ink-body)] text-xs" placeholder="Search key, title, label…" value="${esc(this.search)}" autocomplete="off" aria-label="Search tasks in hierarchy">
                      </label>
                    </div>

                    <div class="hier-filter-group flex flex-col gap-1.5">
                      <span class="hier-filter-label text-[11px] font-semibold uppercase tracking-wider text-[var(--sap-ink-meta)]">Project Scope</span>
                      <div class="hier-project-tabs flex items-center gap-1.5 flex-wrap" role="group" aria-label="Project Scope">
                        <button type="button" class="hier-proj-pill ${!AppState.selectedProjectId ? 'is-active' : ''} inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-xs cursor-pointer transition-colors" data-hier-action="select-project" data-project-id="" title="All Projects">
                          <i class="fa-solid fa-diagram-project text-[10px]"></i> All Projects
                        </button>
                        ${AppState.projects.map(p => `
                          <button type="button" class="hier-proj-pill ${AppState.selectedProjectId === p.id ? 'is-active' : ''} inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-xs cursor-pointer transition-colors" data-hier-action="select-project" data-project-id="${esc(p.id)}" title="${esc(p.name)}">
                            <span class="hier-proj-dot w-2 h-2 rounded-sm shrink-0" style="background: ${p.color || '#0057d2'};"></span>
                            <span>${esc(p.name)}</span>
                          </button>
                        `).join('')}
                      </div>
                    </div>

                    <div class="hier-filter-group flex flex-col gap-1.5">
                      <span class="hier-filter-label text-[11px] font-semibold uppercase tracking-wider text-[var(--sap-ink-meta)]">Status</span>
                      <div class="hier-legend flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filter by status">
                        ${StatusControl.ORDER.map(s => `
                          <button type="button" class="hier-legend-chip ${this.statusFilter.has(s) ? 'is-active' : ''} ${this.statusFilter.size && !this.statusFilter.has(s) ? 'is-muted' : ''} inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-xs cursor-pointer transition-colors"
                            id="hier-filter-${s}" data-hier-action="filter-status" data-status="${s}" style="--chip-color: var(--status-${s});"
                            title="${this.statusFilter.has(s) ? 'Remove' : 'Show only'} ${StatusControl.label(s)}" aria-pressed="${this.statusFilter.has(s)}">
                            <span class="hier-legend-dot w-2 h-2 rounded-sm shrink-0"></span>
                            <span>${StatusControl.label(s)}</span>
                            <span class="hier-legend-count tabular-nums text-[10px] font-semibold opacity-75 ml-0.5">${st.counts[s] || 0}</span>
                          </button>
                        `).join('')}
                      </div>
                    </div>
                  </div>
                </div>
              ` : ''}
            </div>

            <div class="hier-segment" role="group" aria-label="Layout">
              <button type="button" id="hier-layout-tree"
                class="hier-segment-btn ${this.layout === 'tree' ? 'is-active' : ''}"
                data-hier-action="layout" data-layout="tree" title="Structured tree view" aria-pressed="${this.layout === 'tree'}">
                <i class="fa-solid fa-folder-tree"></i>
                <span>Tree</span>
              </button>
              <button type="button" id="hier-layout-chart"
                class="hier-segment-btn ${this.layout === 'chart' ? 'is-active' : ''}"
                data-hier-action="layout" data-layout="chart" title="Interactive graph view" aria-pressed="${this.layout === 'chart'}">
                <i class="fa-solid fa-diagram-project"></i>
                <span>Graph</span>
              </button>
            </div>

            <button type="button" id="hier-create-task"
              class="btn btn-primary btn-sm hier-new-issue-btn inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium cursor-pointer"
              data-hier-action="create">
              <i class="fa-solid fa-plus text-[11px]"></i> New Issue
            </button>
          </div>
        </header>

        ${tasks.length > 0 ? `
        <!-- KPI Summary Strip -->
        <section class="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-label="Hierarchy metrics">
          <div class="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[var(--sap-canvas)] border border-[var(--border)]">
            <div class="w-9 h-9 rounded-lg bg-[var(--sap-band-blue)] text-[var(--sap-primary)] flex items-center justify-center shrink-0">
              <i class="fa-solid fa-layer-group text-sm"></i>
            </div>
            <div class="min-w-0">
              <div class="text-[11px] font-medium uppercase tracking-wider text-[var(--sap-ink-meta)]">Total Items</div>
              <div class="flex items-baseline gap-2">
                <span class="text-lg font-semibold text-[var(--sap-ink)] tabular-nums leading-tight">${st.total}</span>
                <span class="text-[11px] text-[var(--sap-ink-meta)]">${maxDepth} level${maxDepth === 1 ? '' : 's'} deep</span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[var(--sap-canvas)] border border-[var(--border)]">
            <div class="w-9 h-9 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <i class="fa-solid fa-circle-check text-sm"></i>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-[11px] font-medium uppercase tracking-wider text-[var(--sap-ink-meta)]">Completion</div>
              <div class="flex items-center gap-2">
                <span class="text-lg font-semibold text-[var(--sap-ink)] tabular-nums leading-tight">${st.pct}%</span>
                <span class="text-[11px] text-[var(--sap-ink-meta)] tabular-nums">${st.done}/${st.total}</span>
              </div>
              <div class="w-full h-1.5 rounded bg-[var(--sap-band)] overflow-hidden mt-1">
                <div class="h-full bg-emerald-500 transition-all duration-300" style="width: ${st.pct}%;"></div>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[var(--sap-canvas)] border border-[var(--border)]">
            <div class="w-9 h-9 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <i class="fa-solid fa-bolt text-sm"></i>
            </div>
            <div class="min-w-0">
              <div class="text-[11px] font-medium uppercase tracking-wider text-[var(--sap-ink-meta)]">In Motion</div>
              <div class="flex items-baseline gap-2">
                <span class="text-lg font-semibold text-[var(--sap-ink)] tabular-nums leading-tight">${inProgressCount}</span>
                <span class="text-[11px] text-[var(--sap-ink-meta)]">active / review</span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-3 px-3.5 py-2.5 rounded-lg bg-[var(--sap-canvas)] border ${attentionCount > 0 ? 'border-rose-500/40' : 'border-[var(--border)]'}">
            <div class="w-9 h-9 rounded-lg ${attentionCount > 0 ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'bg-[var(--sap-chrome)] text-[var(--sap-ink-meta)]'} flex items-center justify-center shrink-0">
              <i class="fa-solid fa-triangle-exclamation text-sm"></i>
            </div>
            <div class="min-w-0">
              <div class="text-[11px] font-medium uppercase tracking-wider text-[var(--sap-ink-meta)]">Needs Attention</div>
              <div class="flex items-baseline gap-2">
                <span class="text-lg font-semibold ${attentionCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--sap-ink)]'} tabular-nums leading-tight">${attentionCount}</span>
                <span class="text-[11px] text-[var(--sap-ink-meta)]">${blockedCount} blocked · ${overdueCount} overdue</span>
              </div>
            </div>
          </div>
        </section>
        ` : ''}

        ${tree.length === 0 ? this.renderEmpty(tasks.length) : `
          ${this.layout === 'chart' ? `
            <section class="hier-graph-shell relative rounded-xl border border-[var(--border)] overflow-hidden bg-[var(--sap-chrome)]" aria-label="Task hierarchy graph">
              <div class="hier-canvas is-chart" id="hier-canvas">
                <div class="hier-chart-viewport" id="hier-chart-viewport" style="${this.zoom !== 1 ? `transform: scale(${this.zoom}); transform-origin: top center;` : ''}">
                  <svg class="hier-chart-svg" id="hier-chart-svg" aria-hidden="true"></svg>
                  <div class="hier-chart-container" id="hier-chart-container">
                    ${tree.map(projectNode => `
                      <div class="hier-chart-project-tree" data-project-tree="${esc(projectNode.key)}">
                        <ul class="hier-tree hier-root" role="tree">
                          ${this.renderNode(projectNode, 0)}
                        </ul>
                      </div>
                    `).join('')}
                  </div>
                </div>
              </div>

              <!-- Floating Graph Controls (Bottom-Left) -->
              <div class="hier-graph-hud absolute bottom-4 left-4 z-20 flex items-center gap-1 p-1 rounded-xl border border-[var(--border)] bg-[var(--sap-canvas)]/95 backdrop-blur-md shadow-lg">
                <button type="button" class="w-8 h-8 grid place-items-center rounded-lg border-0 bg-transparent text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] cursor-pointer transition-colors" data-hier-action="zoom" data-delta="-0.1" title="Zoom out (Ctrl + scroll)">
                  <i class="fa-solid fa-minus text-xs"></i>
                </button>
                <button type="button" id="hier-graph-zoom-val" class="min-w-[48px] h-8 px-1.5 grid place-items-center rounded-lg border-0 bg-transparent text-xs font-semibold tabular-nums text-[var(--sap-ink)] hover:bg-[var(--sap-chrome)] cursor-pointer transition-colors" data-hier-action="zoom-reset" title="Reset zoom to 100%">
                  ${Math.round(this.zoom * 100)}%
                </button>
                <button type="button" class="w-8 h-8 grid place-items-center rounded-lg border-0 bg-transparent text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] cursor-pointer transition-colors" data-hier-action="zoom" data-delta="0.1" title="Zoom in (Ctrl + scroll)">
                  <i class="fa-solid fa-plus text-xs"></i>
                </button>
                <span class="w-px h-5 bg-[var(--border)] mx-0.5"></span>
                <button type="button" class="w-8 h-8 grid place-items-center rounded-lg border-0 bg-transparent text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] cursor-pointer transition-colors" data-hier-action="center-chart" title="Center graph">
                  <i class="fa-solid fa-crosshairs text-xs"></i>
                </button>
                <button type="button" class="w-8 h-8 grid place-items-center rounded-lg border-0 bg-transparent text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] cursor-pointer transition-colors" data-hier-action="expand-all" title="Expand all nodes">
                  <i class="fa-solid fa-maximize text-xs"></i>
                </button>
                <button type="button" class="w-8 h-8 grid place-items-center rounded-lg border-0 bg-transparent text-[var(--sap-ink-body)] hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-primary)] cursor-pointer transition-colors" data-hier-action="collapse-all" title="Collapse subtrees">
                  <i class="fa-solid fa-minimize text-xs"></i>
                </button>
              </div>

              <!-- Floating Graph Legend (Bottom-Right) -->
              <div class="hier-graph-hud hidden md:flex absolute bottom-4 right-4 z-20 items-center gap-3 px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--sap-canvas)]/95 backdrop-blur-md shadow-lg text-[11px] font-medium text-[var(--sap-ink-meta)]">
                ${StatusControl.ORDER.filter(s => st.counts[s] > 0).map(s => `
                  <button type="button" class="inline-flex items-center gap-1.5 border-0 bg-transparent p-0 cursor-pointer transition-opacity ${this.statusFilter.size && !this.statusFilter.has(s) ? 'opacity-40' : 'opacity-100 hover:text-[var(--sap-ink)]'}" data-hier-action="filter-status" data-status="${s}" title="Filter by ${StatusControl.label(s)}">
                    <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background: var(--status-${s});"></span>
                    <span>${StatusControl.label(s)}</span>
                    <span class="tabular-nums font-semibold text-[var(--sap-ink)]">${st.counts[s]}</span>
                  </button>
                `).join('')}
                <span class="w-px h-3.5 bg-[var(--border)]"></span>
                <span class="text-[10px] opacity-75"><i class="fa-solid fa-hand mr-1"></i>Drag to pan</span>
              </div>
            </section>
          ` : `
            <section class="hier-canvas is-tree rounded-xl border border-[var(--border)] bg-[var(--sap-canvas)] overflow-hidden" id="hier-canvas" aria-label="Task hierarchy tree">
              <!-- Sticky Column Header -->
              <div class="hier-tree-thead hidden md:grid items-center gap-3 px-4 py-2.5 bg-[var(--sap-chrome)] border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wider text-[var(--sap-ink-meta)] select-none">
                <div>Structure &amp; Title</div>
                <div>Status</div>
                <div class="text-center">Priority</div>
                <div class="text-center">Est.</div>
                <div>Due</div>
                <div>Progress</div>
                <div class="text-right">Actions</div>
              </div>
              <div class="hier-tree-viewport">
                <ul class="hier-tree hier-root m-0 p-0 list-none divide-y divide-[var(--border)]" role="tree">
                  ${tree.map(n => this.renderNode(n, 0)).join('')}
                </ul>
              </div>
            </section>
          `}
          ${this.hasActiveFilters() ? `
            <p class="hier-filter-note flex items-center gap-2 px-3 py-2 m-0 rounded-lg bg-[var(--sap-band-blue)] border border-[var(--sap-primary)]/20 text-xs text-[var(--sap-ink-body)]">
              <i class="fa-solid fa-circle-info text-[var(--sap-primary)]"></i>
              <span>Showing <strong>${visibleCount}</strong> matching item${visibleCount === 1 ? '' : 's'} with parent context. Dimmed rows don't match the active filter.</span>
            </p>` : ''}
        `}
      </div>
    `;

    this.attachListeners(container);

    if (this.layout === 'chart') {
      const needsCenter = !this._hasCentered;
      this._lastSvgSignature = '';
      if (this._svgRaf) cancelAnimationFrame(this._svgRaf);
      this._svgRaf = requestAnimationFrame(() => {
        this._svgRaf = null;
        this.updateChartSvg();
        if (needsCenter) {
          this.centerChart();
          this._hasCentered = true;
        }
      });
    }
  },

  depthOf(nodes) {
    let max = 0;
    const walk = (n, d) => {
      if (n.kind === 'task') max = Math.max(max, d);
      n.children.forEach(c => walk(c, n.kind === 'task' ? d + 1 : d));
    };
    nodes.forEach(n => walk(n, 1));
    return max;
  },

  renderEmpty(totalTasks) {
    if (totalTasks && this.hasActiveFilters()) {
      return `
        <section class="hier-empty flex flex-col items-center justify-center gap-3 py-14 px-6 rounded-xl border border-dashed border-[var(--border-bold)] bg-[var(--sap-canvas)] text-center">
          <div class="w-12 h-12 rounded-xl bg-[var(--sap-band-blue)] text-[var(--sap-primary)] flex items-center justify-center">
            <i class="fa-solid fa-filter text-lg"></i>
          </div>
          <div class="space-y-1">
            <strong class="block text-base font-semibold text-[var(--sap-ink)]">No tasks match these filters</strong>
            <span class="block text-sm text-[var(--sap-ink-meta)]">Try adjusting your search query or clearing active status filters.</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm mt-1 inline-flex items-center gap-1.5 rounded-lg" data-hier-action="clear-filters">
            <i class="fa-solid fa-rotate-left text-xs"></i> Clear filters
          </button>
        </section>`;
    }
    return `
      <section class="hier-empty flex flex-col items-center justify-center gap-3 py-16 px-6 rounded-xl border border-dashed border-[var(--border-bold)] bg-[var(--sap-canvas)] text-center">
        <div class="w-14 h-14 rounded-xl bg-[var(--sap-band-blue)] text-[var(--sap-primary)] flex items-center justify-center">
          <i class="fa-solid fa-sitemap text-2xl"></i>
        </div>
        <div class="space-y-1 max-w-md">
          <strong class="block text-base font-semibold text-[var(--sap-ink)]">Nothing to map yet</strong>
          <span class="block text-sm text-[var(--sap-ink-meta)]">Create tasks and break them into subtasks to visualize your project structure here.</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm mt-1 inline-flex items-center gap-1.5 rounded-lg" data-hier-action="create">
          <i class="fa-solid fa-plus text-xs"></i> Create a task
        </button>
      </section>`;
  },

  isCollapsed(node) {
    // While filtering, always expand so matches are visible
    if (this.hasActiveFilters()) return false;
    return this.collapsed.has(node.key);
  },

  renderNode(node, depth) {
    const hasKids = node.children.length > 0;
    const collapsed = hasKids && this.isCollapsed(node);
    const card = this.layout === 'tree'
      ? this.renderTreeRow(node, collapsed, depth)
      : this.renderGraphCard(node, collapsed);

    return `
      <li class="hier-node kind-${node.kind} ${collapsed ? 'is-collapsed' : ''} ${hasKids ? 'has-children' : ''}" role="treeitem" aria-expanded="${hasKids ? !collapsed : 'false'}" data-node-key="${Utils.escapeHTML(node.key)}" data-depth="${depth}">
        ${card}
        ${hasKids && !collapsed ? `
          <ul class="hier-tree hier-children" role="group">
            ${node.children.map(c => this.renderNode(c, depth + 1)).join('')}
          </ul>` : ''}
      </li>
    `;
  },

  /** Returns clean Tailwind color tokens for task types */
  typeStyle(type) {
    switch (type) {
      case 'bug': return 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20';
      case 'story': return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20';
      case 'epic': return 'bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20';
      case 'improvement': return 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20';
      case 'subtask': return 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20';
      default: return 'bg-[var(--sap-chrome)] text-[var(--sap-ink-meta)] border-[var(--border)]';
    }
  },

  renderTreeGuides(depth) {
    if (depth <= 0) return '';
    let guides = '';
    for (let i = 0; i < depth; i++) {
      const isLast = i === depth - 1;
      guides += `<span class="hier-guide-col relative w-6 shrink-0 self-stretch ${isLast ? 'is-branch' : ''}" aria-hidden="true"></span>`;
    }
    return guides;
  },

  renderTreeRow(node, collapsed, depth) {
    const esc = Utils.escapeHTML;
    if (node.kind === 'project') {
      const p = node.project;
      const tasks = this.collectTasks(node);
      const color = p.color || '#0057d2';
      return `
        <div class="hier-card hier-card-project hier-tree-row hier-tree-project group relative grid items-center gap-3 px-4 py-2.5 bg-[var(--sap-chrome)] hover:bg-[var(--sap-band-blue)]/40 transition-colors" style="--hc-color: ${color};" data-project-id="${esc(p.id)}">
          <div class="flex items-center gap-2 min-w-0">
            ${this.renderToggle(node, collapsed)}
            <span class="hier-project-icon grid place-items-center w-8 h-8 shrink-0 rounded-lg text-sm border" style="background: color-mix(in srgb, ${color} 14%, transparent); border-color: color-mix(in srgb, ${color} 30%, transparent); color: ${color};">
              <i class="fa-solid ${esc(p.icon || 'fa-folder-tree')}"></i>
            </span>
            <div class="flex items-center gap-2 min-w-0">
              <span class="px-1.5 py-0.5 rounded bg-[var(--sap-band-blue)] text-[var(--sap-primary)] text-[10px] font-bold uppercase tracking-wider shrink-0">Project</span>
              ${p.key ? `<span class="text-xs font-semibold text-[var(--sap-primary)] tabular-nums shrink-0">${esc(p.key)}</span>` : ''}
              <span class="text-sm font-semibold text-[var(--sap-ink)] truncate">${esc(p.name)}</span>
              <span class="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--sap-canvas)] border border-[var(--border)] text-[10px] font-medium text-[var(--sap-ink-meta)] tabular-nums shrink-0">${tasks.length}</span>
            </div>
          </div>
          <div class="hidden md:block text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:block text-center text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:block text-center text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:block text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:flex items-center">${this.renderDistribution(tasks)}</div>
          <div class="flex items-center justify-end gap-1">
            ${tasks.length ? `<button type="button" class="w-7 h-7 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] hover:bg-[var(--sap-canvas)] hover:border-[var(--border)] hover:text-[var(--sap-ink)] cursor-pointer transition-colors" data-hier-action="branch-status" title="Set status for all ${tasks.length} tasks"><i class="fa-solid fa-layer-group text-[11px]"></i></button>` : ''}
            <button type="button" class="w-7 h-7 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] hover:bg-[var(--sap-primary)] hover:text-white cursor-pointer transition-colors" data-hier-action="add-task" title="Add task to ${esc(p.name)}"><i class="fa-solid fa-plus text-[11px]"></i></button>
          </div>
        </div>
      `;
    }

    if (node.kind === 'epic' || node.kind === 'group') {
      const tasks = this.collectTasks(node);
      const isGroup = node.kind === 'group';
      const color = isGroup ? '#64748b' : (node.epic.color || '#7c3aed');
      const title = isGroup ? node.label : node.epic.title;
      return `
        <div class="hier-card hier-card-epic hier-tree-row ${isGroup ? 'is-group' : ''} group relative grid items-center gap-3 px-4 py-2 bg-[var(--sap-canvas)] hover:bg-[var(--sap-chrome)]/80 border-t border-[var(--border)]/60 transition-colors" style="--hc-color: ${color};" data-project-id="${esc(node.project.id)}">
          <div class="flex items-center gap-2 min-w-0">
            ${this.renderTreeGuides(depth)}
            ${this.renderToggle(node, collapsed)}
            <span class="hier-epic-icon grid place-items-center w-6 h-6 shrink-0 rounded-md text-[11px] border" style="background: color-mix(in srgb, ${color} 12%, transparent); border-color: color-mix(in srgb, ${color} 28%, transparent); color: ${color};">
              <i class="fa-solid ${isGroup ? 'fa-inbox' : 'fa-bolt'}"></i>
            </span>
            <span class="px-1.5 py-0.5 rounded ${isGroup ? 'bg-[var(--sap-chrome)] text-[var(--sap-ink-meta)]' : 'bg-[var(--sap-band-lavender)] text-[var(--text-discovery)]'} text-[10px] font-bold uppercase tracking-wider shrink-0">${isGroup ? 'Group' : 'Epic'}</span>
            <span class="text-[13.5px] font-semibold text-[var(--sap-ink)] truncate">${esc(title)}</span>
            <span class="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-full bg-[var(--sap-chrome)] text-[10px] font-medium text-[var(--sap-ink-meta)] tabular-nums shrink-0">${tasks.length}</span>
          </div>
          <div class="hidden md:block text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:block text-center text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:block text-center text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:block text-xs text-[var(--sap-ink-meta)]">—</div>
          <div class="hidden md:flex items-center">${this.renderDistribution(tasks)}</div>
          <div class="flex items-center justify-end gap-1">
            <button type="button" class="w-7 h-7 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-chrome)] hover:border-[var(--border)] hover:text-[var(--sap-ink)] cursor-pointer transition-all" data-hier-action="branch-status" title="Set status for all ${tasks.length} tasks"><i class="fa-solid fa-layer-group text-[11px]"></i></button>
            <button type="button" class="w-7 h-7 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-band-blue)] hover:text-[var(--sap-primary)] cursor-pointer transition-all" data-hier-action="add-task" title="Add task"><i class="fa-solid fa-plus text-[11px]"></i></button>
          </div>
        </div>
      `;
    }

    // Task / Subtask Row
    const t = node.task;
    const isDone = t.status === 'done';
    const nextStatus = StatusControl.next(t.status);
    const descendants = this.collectTasks(node).slice(1);
    const hasKids = node.children.length > 0;
    const typeIcon = this.TYPE_ICON[t.type] || 'fa-square-check';

    let dueHTML = '<span class="text-xs text-[var(--sap-ink-meta)]/50">—</span>';
    if (t.dueDate) {
      const due = new Date(t.dueDate);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const overdue = !isDone && t.status !== 'cancelled' && due < today;
      dueHTML = `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] tabular-nums whitespace-nowrap ${overdue ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 font-semibold' : 'text-[var(--sap-ink-meta)]'}" title="Due ${Utils.formatDate(t.dueDate)}"><i class="fa-regular fa-calendar text-[10px]"></i>${Utils.formatDate(t.dueDate)}</span>`;
    }

    return `
      <div class="hier-card hier-card-task hier-tree-row status-${esc(t.status)} ${isDone ? 'is-done' : ''} ${node.match === false ? 'is-context' : ''} group relative grid items-center gap-3 px-4 py-2 bg-[var(--sap-canvas)] hover:bg-[var(--sap-band-blue)]/35 border-t border-[var(--border)]/50 transition-colors"
        style="--hc-color: var(--status-${esc(t.status)});" data-task-id="${esc(t.id)}" tabindex="-1">
        <!-- Structure & Title -->
        <div class="flex items-center gap-2 min-w-0">
          ${this.renderTreeGuides(depth)}
          ${this.renderToggle(node, collapsed)}
          <button type="button" class="hier-check grid place-items-center w-[18px] h-[18px] shrink-0 rounded border-[1.5px] ${isDone ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-[var(--sap-hairline)]/70 bg-transparent text-transparent hover:border-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10'} text-[9px] cursor-pointer transition-colors" data-hier-action="toggle-done" aria-pressed="${isDone}" title="${isDone ? 'Reopen task' : 'Mark as done'}">
            <i class="fa-solid fa-check"></i>
          </button>
          <span class="inline-flex items-center justify-center w-5 h-5 rounded border shrink-0 text-[10px] ${this.typeStyle(t.type)}" title="${esc(t.type || 'task')}">
            <i class="fa-solid ${typeIcon}"></i>
          </span>
          <span class="text-[11px] font-semibold text-[var(--sap-ink-meta)] tabular-nums shrink-0">${esc(t.key)}</span>
          <span class="hier-task-title text-[13.5px] font-medium truncate cursor-pointer hover:text-[var(--sap-primary)] hover:underline ${isDone ? 'line-through text-[var(--sap-ink-meta)]' : 'text-[var(--sap-ink)]'}" data-hier-action="open" title="Click to view details: ${esc(t.title)}">${esc(t.title)}</span>
          ${hasKids ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--sap-chrome)] border border-[var(--border)] text-[10px] font-medium text-[var(--sap-ink-meta)] tabular-nums shrink-0" title="${descendants.length} nested subtask${descendants.length === 1 ? '' : 's'}"><i class="fa-solid fa-code-branch text-[8px]"></i>${descendants.length}</span>` : ''}
        </div>

        <!-- Status -->
        <div class="hidden md:flex items-center">
          ${StatusControl.pillHTML(t, 'hier-status-pill')}
        </div>

        <!-- Priority -->
        <div class="hidden md:flex items-center justify-center">
          <span class="planner-prio prio-${esc(t.priority)} inline-flex items-center justify-center w-6 h-6 rounded-md bg-[var(--sap-chrome)] text-[11px]" title="${esc(t.priority)} priority">
            <i class="${this.PRIORITY_ICON[t.priority] || 'fa-solid fa-equals'}"></i>
          </span>
        </div>

        <!-- Estimate -->
        <div class="hidden md:flex items-center justify-center">
          ${t.storyPoints > 0 ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--sap-chrome)] text-[11px] font-semibold text-[var(--sap-ink-body)] tabular-nums">${t.storyPoints}</span>` : `<span class="text-xs text-[var(--sap-ink-meta)]/50">—</span>`}
        </div>

        <!-- Due Date -->
        <div class="hidden md:flex items-center">${dueHTML}</div>

        <!-- Progress -->
        <div class="hidden md:flex items-center">
          ${descendants.length ? this.renderDistribution(descendants) : `<span class="text-[11px] text-[var(--sap-ink-meta)]/50">${isDone ? '100%' : '—'}</span>`}
        </div>

        <!-- Actions -->
        <div class="flex items-center justify-end gap-1">
          ${!isDone && t.status !== 'cancelled' ? `
            <button type="button" class="hier-advance-btn hidden lg:inline-flex items-center gap-1 h-6 px-2 rounded-md border border-[var(--border)] bg-[var(--sap-canvas)] opacity-0 group-hover:opacity-100 hover:border-[var(--sap-primary)] hover:bg-[var(--sap-band-blue)] text-[var(--sap-ink-body)] hover:text-[var(--sap-primary)] text-[10px] font-semibold whitespace-nowrap cursor-pointer transition-all" data-hier-action="advance" title="Advance to ${StatusControl.label(nextStatus)}">
              <span>${StatusControl.label(nextStatus)}</span>
              <i class="fa-solid fa-arrow-right text-[8px]"></i>
            </button>` : ''}
          ${descendants.length ? `<button type="button" class="w-6 h-6 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-chrome)] hover:border-[var(--border)] hover:text-[var(--sap-ink)] cursor-pointer transition-all" data-hier-action="branch-status" title="Set status for branch"><i class="fa-solid fa-layer-group text-[10px]"></i></button>` : ''}
          <button type="button" class="w-6 h-6 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-band-blue)] hover:text-[var(--sap-primary)] cursor-pointer transition-all" data-hier-action="add-subtask" title="Add child subtask"><i class="fa-solid fa-plus text-[10px]"></i></button>
        </div>
      </div>
    `;
  },

  renderGraphCard(node, collapsed) {
    if (node.kind === 'project') return this.renderProjectCard(node, collapsed);
    if (node.kind === 'epic' || node.kind === 'group') return this.renderEpicCard(node, collapsed);
    return this.renderTaskCard(node, collapsed);
  },

  renderToggle(node, collapsed) {
    if (!node.children.length) return '<span class="hier-toggle is-leaf" aria-hidden="true"></span>';
    const count = this.collectTasks(node).length - (node.task ? 1 : 0);
    return `
      <button type="button" class="hier-toggle relative grid place-items-center w-6 h-6 shrink-0 rounded-md border border-[var(--border)] bg-[var(--sap-chrome)] text-[var(--sap-ink-meta)] hover:bg-[var(--sap-band-blue)] hover:text-[var(--sap-primary)] hover:border-[var(--sap-primary)] text-[10px] cursor-pointer transition-colors" data-hier-action="toggle" title="${collapsed ? 'Expand' : 'Collapse'}" aria-label="${collapsed ? 'Expand' : 'Collapse'}">
        <i class="fa-solid fa-chevron-right transition-transform duration-150"></i>
        ${collapsed ? `<span class="hier-toggle-count absolute -top-1.5 -right-1.5 px-1 rounded bg-[var(--sap-primary)] text-white text-[9px] font-semibold leading-tight tabular-nums">${count}</span>` : ''}
      </button>
    `;
  },

  renderDistribution(tasks) {
    const st = this.stats(tasks);
    if (!st.total) return '';
    const segs = StatusControl.ORDER
      .filter(s => st.counts[s])
      .map(s => `<span class="hier-dist-seg h-full transition-all duration-300" style="flex: ${st.counts[s]}; background: var(--status-${s});" title="${StatusControl.label(s)}: ${st.counts[s]}"></span>`)
      .join('');
    return `
      <div class="hier-rollup flex items-center gap-2 mt-1">
        <div class="hier-dist flex h-1.5 w-28 overflow-hidden rounded-sm bg-[var(--sap-band)]" role="img" aria-label="${st.done} of ${st.total} done">${segs}</div>
        <span class="hier-rollup-text text-[11px] font-medium text-[var(--sap-ink-meta)] tabular-nums whitespace-nowrap">${st.done}/${st.total} · ${st.pct}%</span>
      </div>
    `;
  },

  renderProjectCard(node, collapsed) {
    const esc = Utils.escapeHTML;
    const p = node.project;
    const tasks = this.collectTasks(node);
    const st = this.stats(tasks);
    const hasKids = node.children.length > 0;
    const color = p.color || '#0057d2';
    return `
      <div class="hier-card hier-card-project hier-graph-node group relative flex flex-col rounded-xl bg-[var(--sap-canvas)] border border-[var(--border)] hover:border-[var(--sap-primary)] overflow-visible transition-all" style="--hc-color: ${color};" data-project-id="${esc(p.id)}">
        <div class="h-1.5 w-full rounded-t-[11px]" style="background: ${color};"></div>
        <div class="p-4 pb-5 flex flex-col gap-3">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="hier-project-icon grid place-items-center w-10 h-10 shrink-0 rounded-xl text-base border shadow-sm" style="background: color-mix(in srgb, ${color} 14%, transparent); border-color: color-mix(in srgb, ${color} 30%, transparent); color: ${color};">
                <i class="fa-solid ${esc(p.icon || 'fa-folder-tree')}"></i>
              </span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="text-[10px] font-bold uppercase tracking-wider text-[var(--sap-primary)]">Project</span>
                  ${p.key ? `<span class="text-[10px] font-semibold text-[var(--sap-ink-meta)] tabular-nums">· ${esc(p.key)}</span>` : ''}
                </div>
                <div class="hier-card-title text-[15px] font-bold text-[var(--sap-ink)] leading-snug truncate">${esc(p.name)}</div>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              ${tasks.length ? `<button type="button" class="w-6 h-6 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-ink)] cursor-pointer transition-all" data-hier-action="branch-status" title="Set status for all ${tasks.length} tasks"><i class="fa-solid fa-layer-group text-[10px]"></i></button>` : ''}
              <button type="button" class="w-6 h-6 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-band-blue)] hover:text-[var(--sap-primary)] cursor-pointer transition-all" data-hier-action="add-task" title="Add task"><i class="fa-solid fa-plus text-[10px]"></i></button>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/60">
            ${this.renderDistribution(tasks)}
            <span class="px-2 py-0.5 rounded-full bg-[var(--sap-chrome)] text-[10px] font-semibold text-[var(--sap-ink-meta)] tabular-nums shrink-0">${st.pct}%</span>
          </div>
        </div>
        ${hasKids ? `
          <button type="button" class="hier-chart-toggle-badge" data-hier-action="toggle" title="${collapsed ? 'Expand project branch' : 'Collapse project branch'}">
            <i class="fa-solid ${collapsed ? 'fa-chevron-down' : 'fa-chevron-up'}"></i>
            <span>${tasks.length}</span>
          </button>` : ''}
      </div>
    `;
  },

  renderEpicCard(node, collapsed) {
    const esc = Utils.escapeHTML;
    const tasks = this.collectTasks(node);
    const isGroup = node.kind === 'group';
    const color = isGroup ? '#64748b' : (node.epic.color || '#7c3aed');
    const title = isGroup ? node.label : node.epic.title;
    const hasKids = node.children.length > 0;
    return `
      <div class="hier-card hier-card-epic hier-graph-node ${isGroup ? 'is-group' : ''} group relative flex flex-col rounded-xl bg-[var(--sap-canvas)] border border-[var(--border)] hover:border-[var(--sap-primary)] overflow-visible transition-all" style="--hc-color: ${color};" data-project-id="${esc(node.project.id)}">
        <span class="hier-port-in" aria-hidden="true"></span>
        <div class="h-1 w-full rounded-t-[11px]" style="background: ${color};"></div>
        <div class="p-3.5 pb-4 flex flex-col gap-2.5">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="hier-epic-icon grid place-items-center w-8 h-8 shrink-0 rounded-lg text-xs border" style="background: color-mix(in srgb, ${color} 12%, transparent); border-color: color-mix(in srgb, ${color} 28%, transparent); color: ${color};">
                <i class="fa-solid ${isGroup ? 'fa-inbox' : 'fa-bolt'}"></i>
              </span>
              <div class="min-w-0">
                <span class="text-[10px] font-bold uppercase tracking-wider" style="color: ${color};">${isGroup ? 'Ungrouped' : 'Epic'}</span>
                <div class="hier-card-title text-[13.5px] font-semibold text-[var(--sap-ink)] leading-snug line-clamp-2">${esc(title)}</div>
              </div>
            </div>
            <div class="flex items-center gap-0.5 shrink-0">
              <button type="button" class="w-6 h-6 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-chrome)] hover:text-[var(--sap-ink)] cursor-pointer transition-all" data-hier-action="branch-status" title="Set status for all ${tasks.length} tasks"><i class="fa-solid fa-layer-group text-[10px]"></i></button>
              <button type="button" class="w-6 h-6 grid place-items-center rounded-md border border-transparent bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-band-blue)] hover:text-[var(--sap-primary)] cursor-pointer transition-all" data-hier-action="add-task" title="Add task"><i class="fa-solid fa-plus text-[10px]"></i></button>
            </div>
          </div>
          <div class="pt-2 border-t border-[var(--border)]/60">
            ${this.renderDistribution(tasks)}
          </div>
        </div>
        ${hasKids ? `
          <button type="button" class="hier-chart-toggle-badge" data-hier-action="toggle" title="${collapsed ? 'Expand epic branch' : 'Collapse epic branch'}">
            <i class="fa-solid ${collapsed ? 'fa-chevron-down' : 'fa-chevron-up'}"></i>
            <span>${tasks.length}</span>
          </button>` : ''}
      </div>
    `;
  },

  renderTaskCard(node, collapsed) {
    const esc = Utils.escapeHTML;
    const t = node.task;
    const isDone = t.status === 'done';
    const descendants = this.collectTasks(node).slice(1);
    const hasKids = node.children.length > 0;
    const typeIcon = this.TYPE_ICON[t.type] || 'fa-square-check';

    let dueChip = '';
    if (t.dueDate) {
      const due = new Date(t.dueDate);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const overdue = !isDone && t.status !== 'cancelled' && due < today;
      dueChip = `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium tabular-nums ${overdue ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'bg-[var(--sap-chrome)] text-[var(--sap-ink-meta)]'}" title="Due ${Utils.formatDate(t.dueDate)}"><i class="fa-regular fa-calendar text-[9px]"></i>${Utils.formatDate(t.dueDate)}</span>`;
    }

    return `
      <div class="hier-card hier-card-task hier-graph-node status-${esc(t.status)} ${isDone ? 'is-done' : ''} ${node.match === false ? 'is-context' : ''} group relative flex flex-col rounded-xl bg-[var(--sap-canvas)] border border-[var(--border)] hover:border-[var(--sap-primary)] overflow-visible transition-all"
        style="--hc-color: var(--status-${esc(t.status)});" data-task-id="${esc(t.id)}" tabindex="-1">
        <span class="hier-port-in" aria-hidden="true"></span>
        <div class="h-1 w-full rounded-t-[11px]" style="background: var(--hc-color);"></div>
        <div class="p-3.5 pb-4 flex flex-col gap-2">
          <!-- Top Meta Row -->
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="inline-flex items-center justify-center w-5 h-5 rounded border shrink-0 text-[10px] ${this.typeStyle(t.type)}" title="${esc(t.type || 'task')}">
                <i class="fa-solid ${typeIcon}"></i>
              </span>
              <span class="text-[11px] font-semibold text-[var(--sap-ink-meta)] tabular-nums">${esc(t.key)}</span>
              <span class="planner-prio prio-${esc(t.priority)} text-[10px]" title="${esc(t.priority)} priority"><i class="${this.PRIORITY_ICON[t.priority] || 'fa-solid fa-equals'}"></i></span>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" class="w-5 h-5 grid place-items-center rounded border-0 bg-transparent text-[var(--sap-ink-meta)] opacity-0 group-hover:opacity-100 hover:bg-[var(--sap-band-blue)] hover:text-[var(--sap-primary)] cursor-pointer transition-all" data-hier-action="add-subtask" title="Add child subtask">
                <i class="fa-solid fa-plus text-[9px]"></i>
              </button>
              <button type="button" class="hier-check grid place-items-center w-[18px] h-[18px] shrink-0 rounded border-[1.5px] ${isDone ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-[var(--sap-hairline)]/70 bg-transparent text-transparent hover:border-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10'} text-[9px] cursor-pointer transition-colors" data-hier-action="toggle-done" aria-pressed="${isDone}" title="${isDone ? 'Reopen task' : 'Mark as done'}">
                <i class="fa-solid fa-check"></i>
              </button>
            </div>
          </div>

          <!-- Title -->
          <div class="hier-card-title hier-task-title text-[13px] font-semibold leading-snug cursor-pointer hover:text-[var(--sap-primary)] ${isDone ? 'line-through text-[var(--sap-ink-meta)]' : 'text-[var(--sap-ink)]'}" data-hier-action="open" title="${esc(t.title)}">${esc(t.title)}</div>

          <!-- Footer Bar -->
          <div class="flex items-center justify-between gap-1.5 flex-wrap pt-2 border-t border-[var(--border)]/60">
            ${StatusControl.pillHTML(t, 'hier-status-pill')}
            <div class="flex items-center gap-1">
              ${t.storyPoints > 0 ? `<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--sap-chrome)] text-[10px] font-semibold text-[var(--sap-ink-body)] tabular-nums" title="Story points"><i class="fa-solid fa-star text-[8px] text-amber-500"></i>${t.storyPoints}</span>` : ''}
              ${dueChip}
            </div>
          </div>

          ${descendants.length ? `<div class="pt-1">${this.renderDistribution(descendants)}</div>` : ''}
        </div>
        ${hasKids ? `
          <button type="button" class="hier-chart-toggle-badge" data-hier-action="toggle" title="${collapsed ? `Expand ${descendants.length} subtasks` : 'Collapse subtasks'}">
            <i class="fa-solid ${collapsed ? 'fa-chevron-down' : 'fa-chevron-up'}"></i>
            <span>${descendants.length}</span>
          </button>` : ''}
      </div>
    `;
  },

  // -------------------------------------------------------------
  // EVENTS
  // -------------------------------------------------------------

  findNode(key) {
    const tree = this.buildTree(this.getScopedTasks());
    let found = null;
    const walk = (n) => {
      if (found) return;
      if (n.key === key) { found = n; return; }
      n.children.forEach(walk);
    };
    tree.forEach(walk);
    return found;
  },

  rerender(preserveScroll = true) {
    const container = document.getElementById('view-container');
    if (!preserveScroll && window.Router) {
      Router._pendingResetScroll = true;
    }
    this.render(container);
  },

  attachListeners(container) {
    const root = container.querySelector('#hierarchy-page');
    if (!root) return;

    root.addEventListener('click', (e) => {
      // Status pill → dropdown
      const pill = e.target.closest('[data-status-action="menu"]');
      if (pill && root.contains(pill)) {
        e.stopPropagation();
        StatusControl.openMenu(pill, pill.dataset.taskId);
        return;
      }

      const actionEl = e.target.closest('[data-hier-action]');
      if (!actionEl || !root.contains(actionEl)) return;
      const action = actionEl.dataset.hierAction;
      const nodeEl = actionEl.closest('[data-node-key]');
      const nodeKey = nodeEl ? nodeEl.dataset.nodeKey : null;
      const taskId = nodeKey && nodeKey.startsWith('t:') ? nodeKey.slice(2) : null;

      switch (action) {
        case 'layout':
          this.layout = actionEl.dataset.layout === 'chart' ? 'chart' : 'tree';
          this._hasCentered = false;
          this.rerender(false);
          break;
        case 'toggle-filters':
          e.stopPropagation();
          this.filtersOpen = !this.filtersOpen;
          this.rerender();
          if (this.filtersOpen) {
            const input = document.getElementById('hier-search-input');
            if (input) input.focus({ preventScroll: true });
          }
          break;
        case 'close-filters':
          e.stopPropagation();
          this.filtersOpen = false;
          this.rerender();
          break;
        case 'select-project': {
          e.stopPropagation();
          const pid = actionEl.dataset.projectId || null;
          AppState.selectedProjectId = pid;
          this._hasCentered = false;
          if (window.Router && typeof Router.updateTopbarProjectPicker === 'function') {
            Router.updateTopbarProjectPicker();
          }
          this.rerender(false);
          break;
        }
        case 'create':
          TaskModal.openCreate();
          break;
        case 'toggle':
          if (!nodeKey) break;
          if (this.collapsed.has(nodeKey)) this.collapsed.delete(nodeKey);
          else this.collapsed.add(nodeKey);
          this.rerender();
          break;
        case 'expand-all':
          this.collapsed.clear();
          this.rerender();
          break;
        case 'collapse-all': {
          const tree = this.buildTree(this.getScopedTasks());
          const walk = (n) => {
            // keep projects open so the first level stays visible
            if (n.children.length && n.kind !== 'project') this.collapsed.add(n.key);
            n.children.forEach(walk);
          };
          tree.forEach(walk);
          this.rerender();
          break;
        }
        case 'filter-status': {
          e.stopPropagation();
          const s = actionEl.dataset.status;
          if (this.statusFilter.has(s)) this.statusFilter.delete(s);
          else this.statusFilter.add(s);
          this.rerender();
          break;
        }
        case 'clear-filters':
          e.stopPropagation();
          this.statusFilter.clear();
          this.search = '';
          this.rerender();
          break;
        case 'zoom':
          this.zoom = Math.min(1.5, Math.max(0.4, Math.round((this.zoom + parseFloat(actionEl.dataset.delta)) * 10) / 10));
          this.applyZoom();
          break;
        case 'zoom-reset':
          this.zoom = 1;
          this.applyZoom();
          break;
        case 'center-chart':
          this.centerChart();
          break;
        case 'open':
          if (taskId) TaskModal.openDetail(taskId);
          break;
        case 'toggle-done':
          if (taskId) StatusControl.toggleDone(taskId);
          break;
        case 'advance':
          if (taskId) StatusControl.advance(taskId);
          break;
        case 'add-subtask': {
          const task = taskId && AppState.tasks.find(t => t.id === taskId);
          if (task) TaskModal.openCreate({ parentId: task.id, projectId: task.projectId });
          break;
        }
        case 'add-task': {
          const card = actionEl.closest('[data-project-id]');
          TaskModal.openCreate(card ? { projectId: card.dataset.projectId } : {});
          break;
        }
        case 'branch-status': {
          const node = nodeKey && this.findNode(nodeKey);
          if (!node) break;
          const ids = this.collectTasks(node).map(t => t.id);
          if (!ids.length) break;
          StatusControl.openMenu(actionEl, ids, {
            title: node.kind === 'task' ? `Set ${node.task.key} + subtasks` : `Set all ${ids.length} tasks`,
            currentValue: ''
          });
          break;
        }
      }
    });

    // Search (debounced, keeps focus/caret after re-render)
    const searchInput = root.querySelector('#hier-search-input');
    if (searchInput) {
      let timer = null;
      searchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.search = searchInput.value;
          const caret = searchInput.selectionStart;
          this.rerender();
          const next = document.getElementById('hier-search-input');
          if (next) {
            next.focus({ preventScroll: true });
            try { next.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
          }
        }, 180);
      });
    }

    // Right-click → full context menu
    root.addEventListener('contextmenu', (e) => {
      const card = e.target.closest('.hier-card-task');
      if (!card || typeof ContextMenu === 'undefined') return;
      const task = AppState.tasks.find(t => t.id === card.dataset.taskId);
      if (!task) return;
      e.preventDefault();
      ContextMenu.open(e.clientX, e.clientY, task);
    });

    // Keyboard: Enter opens, Space toggles collapse on focused card
    root.addEventListener('keydown', (e) => {
      const card = e.target.closest && e.target.closest('.hier-card-task');
      if (!card || e.target !== card) return;
      if (e.key === 'Enter') TaskModal.openDetail(card.dataset.taskId);
    });

    // Chart: drag-to-pan on empty canvas space
    const canvas = root.querySelector('#hier-canvas.is-chart');
    if (canvas) {
      let panning = false, sx = 0, sy = 0, sl = 0, stp = 0;
      canvas.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('.hier-card, button, input')) return;
        panning = true;
        sx = e.clientX; sy = e.clientY; sl = canvas.scrollLeft; stp = canvas.scrollTop;
        canvas.classList.add('is-panning');
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!panning) return;
        canvas.scrollLeft = sl - (e.clientX - sx);
        canvas.scrollTop = stp - (e.clientY - sy);
      });
      const end = () => { panning = false; canvas.classList.remove('is-panning'); };
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);

      // Ctrl/Cmd + Wheel zoom for smooth graph exploration
      canvas.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        this.zoom = Math.min(1.5, Math.max(0.4, Math.round((this.zoom + delta) * 10) / 10));
        this.applyZoom();
      }, { passive: false });
    }

    // Close filter popover on outside click or Escape (registered once)
    if (!this._outsideFilterHandler) {
      this._outsideFilterHandler = (e) => {
        if (!this.filtersOpen) return;
        const page = document.getElementById('hierarchy-page');
        if (!page) {
          this.filtersOpen = false;
          return;
        }
        if (e.target.closest('.hier-filter-trigger-wrap')) return;
        this.filtersOpen = false;
        this.rerender();
      };
      document.addEventListener('click', this._outsideFilterHandler);
    }
    if (!this._filterEscHandler) {
      this._filterEscHandler = (e) => {
        if (e.key === 'Escape' && this.filtersOpen && document.getElementById('hierarchy-page')) {
          this.filtersOpen = false;
          this.rerender();
        }
      };
      document.addEventListener('keydown', this._filterEscHandler);
    }

    // Auto-update curves on window resize & container resize (never observe viewport+SVG to avoid loops)
    if (!this._resizeHandler) {
      this._resizeHandler = () => {
        if (this.layout !== 'chart') return;
        if (this._svgRaf) cancelAnimationFrame(this._svgRaf);
        this._svgRaf = requestAnimationFrame(() => {
          this._svgRaf = null;
          this.updateChartSvg();
        });
      };
      window.addEventListener('resize', this._resizeHandler);
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
    }
    const chartContainer = root.querySelector('#hier-chart-container');
    if (chartContainer && window.ResizeObserver) {
      if (!this._resizeObserver) {
        this._resizeObserver = new ResizeObserver(() => {
          if (this.layout !== 'chart') return;
          if (this._svgRaf) cancelAnimationFrame(this._svgRaf);
          this._svgRaf = requestAnimationFrame(() => {
            this._svgRaf = null;
            this.updateChartSvg();
          });
        });
      }
      this._resizeObserver.observe(chartContainer);
    }
  },

  applyZoom() {
    const vp = document.getElementById('hier-chart-viewport');
    const lbl = document.getElementById('hier-zoom-reset');
    const hudLbl = document.getElementById('hier-graph-zoom-val');
    if (vp) {
      vp.style.transform = this.zoom !== 1 ? `scale(${this.zoom})` : '';
      vp.style.transformOrigin = 'top center';
    }
    const pct = `${Math.round(this.zoom * 100)}%`;
    if (lbl) lbl.textContent = pct;
    if (hudLbl) hudLbl.textContent = pct;
    this.updateChartSvg();
  },

  centerChart() {
    const canvas = document.getElementById('hier-canvas');
    const container = document.getElementById('hier-chart-container');
    if (!canvas || !container) return;
    requestAnimationFrame(() => {
      const rootCard = container.querySelector('.hier-card-project, .hier-card-epic');
      if (rootCard) {
        const cRect = canvas.getBoundingClientRect();
        const rRect = rootCard.getBoundingClientRect();
        canvas.scrollLeft += (rRect.left + rRect.width / 2) - (cRect.left + cRect.width / 2);
      } else if (container.scrollWidth > canvas.clientWidth) {
        canvas.scrollLeft = (container.scrollWidth - canvas.clientWidth) / 2;
      }
      canvas.scrollTop = 0;
    });
  },

  updateChartSvg() {
    if (this.layout !== 'chart') return;
    const viewport = document.getElementById('hier-chart-viewport');
    const container = document.getElementById('hier-chart-container');
    const svg = document.getElementById('hier-chart-svg');
    if (!viewport || !container || !svg) return;

    const vpRect = viewport.getBoundingClientRect();
    const scale = this.zoom || 1;

    // Measure container only (never viewport.scrollWidth which feeds back from SVG size)
    const totalW = Math.ceil(container.offsetWidth);
    const totalH = Math.ceil(container.offsetHeight);
    if (!totalW || !totalH) return;

    const parentNodes = container.querySelectorAll('.hier-node.has-children:not(.is-collapsed)');
    let paths = '';
    let dots = '';

    parentNodes.forEach(parentNode => {
      const parentCard = parentNode.querySelector(':scope > .hier-card');
      if (!parentCard) return;

      const childNodes = parentNode.querySelectorAll(':scope > .hier-children > .hier-node');
      if (!childNodes.length) return;

      const pRect = parentCard.getBoundingClientRect();
      const badge = parentCard.querySelector('.hier-chart-toggle-badge');
      const bRect = badge ? badge.getBoundingClientRect() : null;

      const x1 = ((pRect.left + pRect.right) / 2 - vpRect.left) / scale;
      const y1 = ((bRect ? bRect.bottom - 1 : pRect.bottom) - vpRect.top) / scale;

      childNodes.forEach(childNode => {
        const childCard = childNode.querySelector(':scope > .hier-card');
        if (!childCard) return;

        const cRect = childCard.getBoundingClientRect();
        const x2 = ((cRect.left + cRect.right) / 2 - vpRect.left) / scale;
        const y2 = (cRect.top - vpRect.top) / scale;

        const dy = y2 - y1;
        const childColor = childCard.style.getPropertyValue('--hc-color') || 'var(--border-bold)';

        const cy1 = y1 + Math.max(18, dy * 0.48);
        const cy2 = y2 - Math.max(18, dy * 0.48);

        const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${cy1.toFixed(1)}, ${x2.toFixed(1)} ${cy2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

        paths += `<path d="${d}" class="hier-edge-bg" stroke="transparent" stroke-width="4" fill="none" stroke-linecap="round"/><path d="${d}" class="hier-edge-path" stroke="${childColor}" stroke-width="1.5" fill="none" stroke-linecap="round" opacity="0.58"/>`;
        dots += `<circle cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="2.75" fill="${childColor}" stroke="var(--h-surface)" stroke-width="1.5"/>`;
      });

      dots += `<circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="2.75" fill="var(--h-edge-anchor)" stroke="var(--h-surface)" stroke-width="1.5"/>`;
    });

    const signature = `${totalW}x${totalH}|${paths}|${dots}`;
    if (signature === this._lastSvgSignature) return;
    this._lastSvgSignature = signature;

    svg.setAttribute('width', totalW);
    svg.setAttribute('height', totalH);
    svg.setAttribute('viewBox', `0 0 ${totalW} ${totalH}`);
    svg.innerHTML = `<g class="hier-edges-paths">${paths}</g><g class="hier-edges-dots">${dots}</g>`;
  }
};
