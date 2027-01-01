/**
 * TaskForge — Sprint Planning & Iteration Workspace
 *
 * Modern, scenario-driven sprint planning interface:
 * - Zero redundant chrome: adapts cleanly to empty, planning-only, active-sprint,
 *   single-project, multi-project, and retrospective scenarios
 * - Executive Active Sprint Command Card with adaptive KPIs, segmented status
 *   distribution bar with elapsed-time pace marker, and 3 execution views
 * - Promoted "Up Next" planning card when no sprint is active (zero duplication)
 * - Scenario-adaptive lower workspace (Upcoming Pipeline, Backlog Pool, Completed History)
 * - Refined Cycle Workspace, Retrospective Report, Stack Sprints, and Picker modals
 */

const BacklogView = {
  activeStatusFilter: 'all', // 'all' | 'todo' | 'inprogress' | 'inreview' | 'done'
  activeViewMode: 'lanes',   // 'lanes' | 'project' | 'board'
  lowerTab: 'planning',      // 'planning' | 'history'
  searchQuery: '',
  doneLaneCollapsed: false,
  _docMenuListenerBound: false,

  _getTypeIcon(type) {
    return {
      bug: 'fa-circle-dot',
      story: 'fa-bookmark',
      epic: 'fa-bolt',
      subtask: 'fa-network-wired'
    }[type] || 'fa-square-check';
  },

  _getPriorityIcon(priority) {
    return {
      critical: 'fa-solid fa-angles-up',
      highest: 'fa-solid fa-angles-up',
      high: 'fa-solid fa-angle-up',
      medium: 'fa-solid fa-equals',
      low: 'fa-solid fa-angle-down',
      lowest: 'fa-solid fa-angles-down'
    }[priority] || 'fa-solid fa-equals';
  },

  _getViewData() {
    const tasks = AppState.tasks || [];
    const selectedProjectId = AppState.selectedProjectId;
    const selectedProject = selectedProjectId
      ? (AppState.projects || []).find(p => p.id === selectedProjectId) || null
      : null;

    const projectSprints = selectedProjectId
      ? AppState.sprints.filter(s => !s.projectId || s.projectId === selectedProjectId)
      : AppState.sprints;

    let filteredTasks = selectedProjectId ? tasks.filter(t => t.projectId === selectedProjectId) : tasks;
    if (AppState.activeFilters && AppState.activeFilters.epicId) {
      filteredTasks = filteredTasks.filter(t => t.epicId === AppState.activeFilters.epicId);
    }

    const activeSprint = projectSprints.find(s => s.status === 'active') || null;
    const plannedSprints = projectSprints
      .filter(s => s.status === 'planned')
      .sort((a, b) => {
        const aTime = a.startDate ? new Date(a.startDate).getTime() : Number.MAX_SAFE_INTEGER;
        const bTime = b.startDate ? new Date(b.startDate).getTime() : Number.MAX_SAFE_INTEGER;
        return aTime - bTime;
      });
    const completedSprints = [...projectSprints.filter(s => s.status === 'completed')].reverse();

    // Pending carried-over tasks still inside a completed sprint's 2-day buffer period
    // Held exclusively in the Buffer Tasks panel until completed or the 2-day buffer expires
    const bufferEntries = typeof AppState.getBufferTasks === 'function'
      ? AppState.getBufferTasks(filteredTasks)
      : [];
    const bufferTaskIds = new Set(bufferEntries.map(e => e.task.id));
    this._bufferByTaskId = new Map(bufferEntries.map(e => [e.task.id, e]));

    const nonBufferTasks = filteredTasks.filter(t => !bufferTaskIds.has(t.id));

    const validSprintIds = new Set((AppState.sprints || []).map(s => s.id));
    const activeTasks = activeSprint ? nonBufferTasks.filter(t => t.sprintId === activeSprint.id) : [];
    const backlogTasks = nonBufferTasks
      .filter(t => (!t.sprintId || !validSprintIds.has(t.sprintId)) && t.status !== 'done' && t.status !== 'cancelled')
      .sort((a, b) => this._sortByItemId(a, b));

    const plannedTotalItems = plannedSprints.reduce(
      (sum, sp) => sum + nonBufferTasks.filter(t => t.sprintId === sp.id).length,
      0
    );
    const plannedTotalPts = plannedSprints.reduce((sum, sp) => {
      return sum + nonBufferTasks.filter(t => t.sprintId === sp.id).reduce((pts, t) => pts + (Number(t.storyPoints) || 0), 0);
    }, 0);

    const completedStatsList = completedSprints.map(s => this._analyzeCompletedSprint(s, filteredTasks.filter(t => t.sprintId === s.id)));
    const avgDeliveryPct = completedStatsList.length
      ? Math.round(completedStatsList.reduce((sum, st) => sum + st.completionPct, 0) / completedStatsList.length)
      : 0;
    const totalCompletedPts = completedStatsList.reduce((sum, st) => sum + st.completedPoints, 0);

    return {
      selectedProjectId,
      selectedProject,
      projectSprints,
      filteredTasks: nonBufferTasks,
      allFilteredTasks: filteredTasks,
      activeSprint,
      plannedSprints,
      completedSprints,
      activeTasks,
      backlogTasks,
      plannedTotalItems,
      plannedTotalPts,
      avgDeliveryPct,
      totalCompletedPts,
      bufferEntries
    };
  },

  _closeAllActionMenus(exceptMenu = null) {
    document.querySelectorAll('.sp-action-menu.is-open').forEach(menu => {
      if (menu !== exceptMenu) {
        menu.classList.remove('is-open');
        const btn = menu.querySelector('[data-sp-menu-toggle]');
        if (btn) btn.setAttribute('aria-expanded', 'false');
      }
    });
  },

  _ensureGlobalMenuListeners() {
    if (this._docMenuListenerBound) return;
    this._docMenuListenerBound = true;

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.sp-action-menu')) {
        this._closeAllActionMenus();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this._closeAllActionMenus();
      }
    });
  },

  attachListeners(container) {
    this._ensureGlobalMenuListeners();

    const createSprintBtn = container.querySelector('#btn-create-sprint');
    if (createSprintBtn) createSprintBtn.addEventListener('click', () => this.openCreateSprintModal());

    const stackSprintsBtn = container.querySelector('#btn-stack-sprints');
    if (stackSprintsBtn) stackSprintsBtn.addEventListener('click', () => this.openStackSprintsModal());

    const toggleAutopilotBtn = container.querySelector('#btn-toggle-sprint-autopilot');
    if (toggleAutopilotBtn) {
      toggleAutopilotBtn.addEventListener('click', () => {
        const currentEnabled = !(AppState.settings && AppState.settings.autoSprintSchedule === false);
        const nextEnabled = !currentEnabled;
        AppState.settings = { ...(AppState.settings || {}), autoSprintSchedule: nextEnabled };
        StorageService.set(StorageService.KEYS.SETTINGS, AppState.settings);
        Toast.info(`Sprint Auto-Pilot ${nextEnabled ? 'enabled (auto open, close & rollover)' : 'paused'}`);
        if (nextEnabled && typeof Automations !== 'undefined' && typeof Automations.checkSprintSchedule === 'function') {
          Automations.checkSprintSchedule();
        }
        this.render(container);
      });
    }

    const resetScopeBtn = container.querySelector('#sp-reset-project-scope');
    if (resetScopeBtn) {
      resetScopeBtn.addEventListener('click', () => {
        AppState.selectedProjectId = null;
        if (typeof Sidebar !== 'undefined' && Sidebar.syncProjectPicker) Sidebar.syncProjectPicker();
        if (typeof Router !== 'undefined' && Router.updateTopbarProjectPicker) Router.updateTopbarProjectPicker();
        AppState.emit('projects:changed', { action: 'select', projectId: null });
        this.render(container);
      });
    }

    // Lower workspace tab switcher ('planning' | 'history')
    container.querySelectorAll('[data-sp-lower-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.lowerTab = btn.dataset.spLowerTab || 'planning';
        this.render(container);
      });
    });

    // Live search input (partial DOM update preserves focus & cursor position)
    const searchInput = container.querySelector('#sp-global-search');
    const clearSearchBtn = container.querySelector('#sp-clear-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value || '';
        if (clearSearchBtn) clearSearchBtn.classList.toggle('is-hidden', !this.searchQuery);
        this._refreshFilteredRegions(container);
      });
    }

    if (clearSearchBtn) {
      clearSearchBtn.addEventListener('click', () => {
        this.searchQuery = '';
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus({ preventScroll: true });
        }
        clearSearchBtn.classList.add('is-hidden');
        this._refreshFilteredRegions(container);
      });
    }

    // Active sprint status filter pills
    container.querySelectorAll('[data-active-status-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.activeStatusFilter || 'all';
        this.activeStatusFilter = (this.activeStatusFilter === target && target !== 'all') ? 'all' : target;
        this.render(container);
      });
    });

    // Active sprint view mode switcher ('lanes' | 'project' | 'board')
    container.querySelectorAll('[data-active-view-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.activeViewMode = btn.dataset.activeViewMode || 'lanes';
        this.render(container);
      });
    });

    // Inline Quick-Add Work Item Form (Active Sprint or Promoted Next-Up Sprint)
    const quickForm = container.querySelector('#sp-active-quick-form');
    if (quickForm) {
      quickForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const titleInput = quickForm.querySelector('#sp-quick-title');
        const projSelect = quickForm.querySelector('#sp-quick-project');
        const prioSelect = quickForm.querySelector('#sp-quick-priority');
        const ptsSelect = quickForm.querySelector('#sp-quick-points');
        const sprintId = quickForm.dataset.sprintId;

        const title = titleInput ? titleInput.value.trim() : '';
        if (!title || !sprintId) return;

        const targetSprint = AppState.sprints.find(s => s.id === sprintId);
        const projectId = (projSelect && projSelect.value)
          || (targetSprint && targetSprint.projectId)
          || AppState.selectedProjectId
          || (AppState.projects[0] && AppState.projects[0].id)
          || 'proj_web';
        const priority = (prioSelect && prioSelect.value) || 'medium';
        const storyPoints = ptsSelect ? Number(ptsSelect.value) || 0 : 0;

        AppState.createTask({
          title,
          projectId,
          sprintId,
          priority,
          storyPoints,
          status: 'todo',
          type: 'task'
        });

        Toast.success(`Added work item to ${targetSprint ? targetSprint.name : 'sprint'}`);
      });
    }

    // Inline Quick-Add Work Item Form inside Backlog Pool (or compact capture strip)
    container.querySelectorAll('#sp-backlog-quick-form').forEach(backlogForm => {
      backlogForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const titleInput = backlogForm.querySelector('#sp-backlog-quick-title');
        const prioSelect = backlogForm.querySelector('#sp-backlog-quick-priority');
        const ptsSelect = backlogForm.querySelector('#sp-backlog-quick-points');

        const title = titleInput ? titleInput.value.trim() : '';
        if (!title) return;

        const projectId = AppState.selectedProjectId
          || (AppState.projects[0] && AppState.projects[0].id)
          || 'proj_web';

        AppState.createTask({
          title,
          projectId,
          sprintId: null,
          priority: (prioSelect && prioSelect.value) || 'medium',
          storyPoints: ptsSelect ? Number(ptsSelect.value) || 0 : 0,
          status: 'backlog',
          type: 'task'
        });

        Toast.success('Captured item in product backlog');
      });
    });

    this._bindDynamicInteractions(container);

    // Delegated page-level actions
    const pageRoot = container.querySelector('.backlog-page');
    if (pageRoot && !pageRoot.dataset.spRootBound) {
      pageRoot.dataset.spRootBound = '1';

      pageRoot.addEventListener('click', (e) => {
        // Overflow menu toggle
        const menuToggle = e.target.closest('[data-sp-menu-toggle]');
        if (menuToggle && pageRoot.contains(menuToggle)) {
          e.stopPropagation();
          const menuWrap = menuToggle.closest('.sp-action-menu');
          if (!menuWrap) return;
          const willOpen = !menuWrap.classList.contains('is-open');
          this._closeAllActionMenus(willOpen ? menuWrap : null);
          menuWrap.classList.toggle('is-open', willOpen);
          menuToggle.setAttribute('aria-expanded', String(willOpen));
          return;
        }

        // Overflow menu item click
        const menuItem = e.target.closest('[data-sp-menu-action]');
        if (menuItem && pageRoot.contains(menuItem)) {
          e.stopPropagation();
          const action = menuItem.dataset.spMenuAction;
          const sprintId = menuItem.dataset.sprintId;
          this._closeAllActionMenus();
          if (!sprintId) return;

          if (action === 'window') {
            this.openSprintDetailModal(sprintId, { openSchedule: true });
          } else if (action === 'edit') {
            this.openEditSprintModal(sprintId);
          } else if (action === 'pull') {
            this.openAddExistingTasksModal(sprintId);
          } else if (action === 'new-task') {
            const sp = AppState.sprints.find(s => s.id === sprintId);
            TaskModal.openCreate({ sprintId, projectId: (sp && sp.projectId) || '' });
          } else if (action === 'delete') {
            AppState.deleteSprint(sprintId);
          } else if (action === 'start') {
            this.startSprint(sprintId);
          }
          return;
        }

        // Collapsible Done swimlane toggle
        const doneToggle = e.target.closest('[data-toggle-done-lane]');
        if (doneToggle && pageRoot.contains(doneToggle)) {
          e.stopPropagation();
          this.doneLaneCollapsed = !this.doneLaneCollapsed;
          const lane = doneToggle.closest('.sp-swimlane');
          if (lane) {
            lane.classList.toggle('is-collapsed', this.doneLaneCollapsed);
            doneToggle.setAttribute('aria-expanded', String(!this.doneLaneCollapsed));
          }
          return;
        }

        const statusFilterReset = e.target.closest('[data-reset-status-filter]');
        if (statusFilterReset && pageRoot.contains(statusFilterReset)) {
          this.activeStatusFilter = 'all';
          this.render(container);
          return;
        }

        const addExistingBtn = e.target.closest('.btn-add-existing');
        if (addExistingBtn && pageRoot.contains(addExistingBtn)) {
          e.stopPropagation();
          this.openAddExistingTasksModal(addExistingBtn.dataset.sprintId);
          return;
        }

        const quickAssignBtn = e.target.closest('[data-quick-assign-task]');
        if (quickAssignBtn && pageRoot.contains(quickAssignBtn)) {
          e.stopPropagation();
          const taskId = quickAssignBtn.dataset.quickAssignTask;
          const targetSprintId = quickAssignBtn.dataset.targetSprintId;
          const task = AppState.tasks.find(t => t.id === taskId);
          const sprint = AppState.sprints.find(s => s.id === targetSprintId);
          if (task && sprint) {
            if (task.status === 'done') {
              Toast.warning('Completed tasks cannot be added to a sprint.');
              return;
            }
            const updates = { sprintId: targetSprintId };
            if (task.status === 'backlog') updates.status = 'todo';
            AppState.updateTask(taskId, updates);
            Toast.success(`Assigned ${task.key} to ${sprint.name}`);
          }
          return;
        }

        const removeSprintBtn = e.target.closest('.btn-remove-from-sprint');
        if (removeSprintBtn && pageRoot.contains(removeSprintBtn)) {
          e.stopPropagation();
          const taskId = removeSprintBtn.dataset.taskId;
          AppState.updateTask(taskId, { sprintId: null });
          Toast.info('Moved work item back to backlog');
          return;
        }

        const openSprintPopup = e.target.closest('[data-open-sprint-popup]');
        if (openSprintPopup && pageRoot.contains(openSprintPopup)) {
          if (!e.target.closest('button:not([data-open-sprint-popup-btn]), .sp-action-menu')) {
            const sprintId = openSprintPopup.dataset.openSprintPopup;
            if (sprintId) this.openSprintDetailModal(sprintId);
            return;
          }
        }

        const openCompletedPopup = e.target.closest('[data-open-completed-popup]');
        if (openCompletedPopup && pageRoot.contains(openCompletedPopup)) {
          if (!e.target.closest('button:not([data-open-completed-popup-btn])')) {
            const sprintId = openCompletedPopup.dataset.openCompletedPopup;
            if (sprintId) this.openSprintReportModal(sprintId);
            return;
          }
        }

        const menuBtn = e.target.closest('[data-status-action="menu"]');
        if (menuBtn && pageRoot.contains(menuBtn)) {
          e.stopPropagation();
          StatusControl.openMenu(menuBtn, menuBtn.dataset.taskId);
          return;
        }

        const openCompletedEl = e.target.closest('[data-completed-task-open]');
        if (openCompletedEl && pageRoot.contains(openCompletedEl)) {
          e.stopPropagation();
          TaskModal.openDetail(openCompletedEl.dataset.completedTaskOpen);
          return;
        }

        const actionEl = e.target.closest('[data-sprint-action]');
        if (!actionEl || !pageRoot.contains(actionEl)) return;
        const card = actionEl.closest('[data-task-id]');
        const taskId = card ? card.dataset.taskId : null;
        if (!taskId) return;
        e.stopPropagation();

        switch (actionEl.dataset.sprintAction) {
          case 'open':
            TaskModal.openDetail(taskId);
            break;
          case 'toggle-done':
            StatusControl.toggleDone(taskId);
            break;
          case 'advance':
            StatusControl.advance(taskId);
            break;
          case 'set-status':
            StatusControl.setStatus(taskId, actionEl.dataset.status);
            break;
        }
      });

      pageRoot.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const doneToggle = e.target.closest('[data-toggle-done-lane]');
        if (doneToggle && pageRoot.contains(doneToggle)) {
          e.preventDefault();
          doneToggle.click();
        }
      });

      pageRoot.addEventListener('contextmenu', (e) => {
        const card = e.target.closest('.backlog-item-row');
        if (!card || typeof ContextMenu === 'undefined') return;
        const task = AppState.tasks.find(t => t.id === card.dataset.taskId);
        if (!task) return;
        e.preventDefault();
        ContextMenu.open(e.clientX, e.clientY, task);
      });
    }
  },

  _refreshFilteredRegions(container) {
    const viewContainer = document.getElementById('view-container');
    const scrollSnapshot = (viewContainer && window.Router && typeof Router.captureScrollState === 'function')
      ? Router.captureScrollState(viewContainer)
      : null;

    const data = this._getViewData();

    const canvasSlot = container.querySelector('[data-sp-refresh="active-canvas"]');
    if (canvasSlot && data.activeSprint) {
      canvasSlot.innerHTML = this._renderActiveCanvasHTML(data.activeSprint, data.activeTasks, data.selectedProjectId);
    }

    const nextUpSlot = container.querySelector('[data-sp-refresh="nextup-items"]');
    if (nextUpSlot && !data.activeSprint && data.plannedSprints[0]) {
      const nextSprint = data.plannedSprints[0];
      const nextTasks = data.filteredTasks.filter(t => t.sprintId === nextSprint.id);
      nextUpSlot.innerHTML = this._renderNextUpItemsHTML(nextSprint, nextTasks, data.selectedProjectId);
    }

    const upcomingSlot = container.querySelector('[data-sp-refresh="upcoming"]');
    if (upcomingSlot) {
      const remainingPlanned = data.activeSprint ? data.plannedSprints : data.plannedSprints.slice(1);
      upcomingSlot.innerHTML = this._renderUpcomingListHTML(remainingPlanned, data.filteredTasks, Boolean(data.activeSprint));
    }

    const backlogSlot = container.querySelector('[data-sp-refresh="backlog"]');
    if (backlogSlot) {
      const quickTargetSprint = data.activeSprint || data.plannedSprints[0] || null;
      backlogSlot.innerHTML = this._renderBacklogPoolList(data.backlogTasks, quickTargetSprint, data.selectedProjectId);
    }

    const bufferSlot = container.querySelector('[data-sp-refresh="buffer"]');
    if (bufferSlot) {
      bufferSlot.innerHTML = this._renderBufferTasksRowsHTML(data.bufferEntries, data.selectedProjectId);
    }

    const historySlot = container.querySelector('[data-sp-refresh="history"]');
    if (historySlot) {
      historySlot.innerHTML = this._renderCompletedHistoryHTML(data.completedSprints, data.allFilteredTasks || data.filteredTasks);
    }

    this._bindDynamicInteractions(container);

    if (scrollSnapshot && viewContainer && window.Router && typeof Router.restoreScrollState === 'function') {
      Router.restoreScrollState(viewContainer, scrollSnapshot);
    }
  },

  _bindDynamicInteractions(container) {
    const pageRoot = container.querySelector('.backlog-page');

    // Draggable work items (Active Sprint + Next-Up + Backlog Pool)
    container.querySelectorAll('.backlog-item-row').forEach(row => {
      if (row.dataset.spDragBound) return;
      row.dataset.spDragBound = '1';

      row.addEventListener('dragstart', (e) => {
        const taskId = row.dataset.taskId;
        row.classList.add('dragging');
        if (pageRoot) pageRoot.classList.add('is-dragging');
        e.dataTransfer.setData('text/plain', taskId);
        e.dataTransfer.effectAllowed = 'move';
      });

      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        if (pageRoot) pageRoot.classList.remove('is-dragging');
        container.querySelectorAll('.sprint-drop-zone, .sp-board-col-body, .sp-swimlane-body, .sp-status-drop-chip').forEach(z => {
          z.classList.remove('drag-over');
        });
      });
    });

    // Status Drop Zones (Board Columns, Swimlanes, and Drag-Revealed Status Dock)
    container.querySelectorAll('[data-status-col]').forEach(col => {
      if (col.dataset.spDropBound) return;
      col.dataset.spDropBound = '1';

      col.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        col.classList.add('drag-over');
      });

      col.addEventListener('dragleave', (e) => {
        if (!col.contains(e.relatedTarget)) {
          col.classList.remove('drag-over');
        }
      });

      col.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        col.classList.remove('drag-over');
        if (pageRoot) pageRoot.classList.remove('is-dragging');

        const taskId = e.dataTransfer.getData('text/plain');
        const targetStatus = col.dataset.statusCol;
        const targetSprintId = col.dataset.sprintId;
        if (!taskId || !targetStatus) return;

        const task = AppState.tasks.find(t => t.id === taskId);
        if (!task) return;

        const updates = {};
        if (targetSprintId && task.sprintId !== targetSprintId) {
          if (task.status === 'done' && targetStatus === 'done') {
            Toast.warning('Completed tasks cannot be added to a sprint.');
            return;
          }
          updates.sprintId = targetSprintId;
        }
        if (task.status !== targetStatus) {
          updates.status = targetStatus;
        }
        if (Object.keys(updates).length > 0) {
          AppState.updateTask(taskId, updates);
        }
      });
    });

    // Sprint & Backlog Drop Zones (empty string data-sprint-id unassigns to backlog)
    container.querySelectorAll('.sprint-drop-zone').forEach(zone => {
      if (zone.dataset.spDropBound) return;
      zone.dataset.spDropBound = '1';

      zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        zone.classList.add('drag-over');
      });

      zone.addEventListener('dragleave', (e) => {
        if (!zone.contains(e.relatedTarget)) {
          zone.classList.remove('drag-over');
        }
      });

      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        if (pageRoot) pageRoot.classList.remove('is-dragging');

        const taskId = e.dataTransfer.getData('text/plain');
        if (!taskId) return;

        const targetSprintId = zone.dataset.sprintId || null;
        const task = AppState.tasks.find(t => t.id === taskId);
        if (!task) return;
        const validSprintIds = new Set((AppState.sprints || []).map(s => s.id));
        const effectiveSprintId = (task.sprintId && validSprintIds.has(task.sprintId)) ? task.sprintId : null;
        if (effectiveSprintId === targetSprintId) return;
        if (targetSprintId && task.status === 'done') {
          Toast.warning('Completed tasks cannot be added to a sprint.');
          return;
        }

        const updates = { sprintId: targetSprintId };
        if (targetSprintId && task.status === 'backlog') {
          updates.status = 'todo';
        }
        AppState.updateTask(taskId, updates);
        const targetSprint = targetSprintId ? AppState.sprints.find(s => s.id === targetSprintId) : null;
        Toast.success(`Moved ${task.key} to ${targetSprint ? targetSprint.name : 'backlog'}`);
      });
    });
  },

  _sortByItemId(a, b) {
    const keyA = a.key || a.id || '';
    const keyB = b.key || b.id || '';
    const cmp = keyA.localeCompare(keyB, undefined, { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return (a.id || '').localeCompare(b.id || '', undefined, { numeric: true, sensitivity: 'base' });
  },

  _groupTasksByProject(tasks) {
    const groups = [];
    const projectMap = new Map();

    (AppState.projects || []).forEach(p => {
      projectMap.set(p.id, { project: p, tasks: [] });
    });

    const noProjectGroup = {
      project: { id: null, name: 'Unassigned Project', key: '', color: '#6B6E76' },
      tasks: []
    };

    tasks.forEach(t => {
      if (t.projectId && projectMap.has(t.projectId)) {
        projectMap.get(t.projectId).tasks.push(t);
      } else {
        noProjectGroup.tasks.push(t);
      }
    });

    projectMap.forEach(group => {
      if (group.tasks.length > 0) {
        group.tasks.sort((a, b) => this._sortByItemId(a, b));
        groups.push(group);
      }
    });

    if (noProjectGroup.tasks.length > 0) {
      noProjectGroup.tasks.sort((a, b) => this._sortByItemId(a, b));
      groups.push(noProjectGroup);
    }

    return groups;
  },

  _matchesQuery(task) {
    const q = (this.searchQuery || '').trim().toLowerCase();
    if (!q) return true;
    return (
      (task.key && task.key.toLowerCase().includes(q)) ||
      (task.title && task.title.toLowerCase().includes(q))
    );
  },

  _renderSegmentedBarHTML(tasks, timeProgressPct = null) {
    const total = tasks.length;
    if (total === 0) return '';

    const counts = {
      done: tasks.filter(t => t.status === 'done').length,
      inreview: tasks.filter(t => t.status === 'inreview').length,
      inprogress: tasks.filter(t => t.status === 'inprogress').length,
      blocked: tasks.filter(t => t.status === 'blocked').length
    };

    const pct = (n) => ((n / total) * 100).toFixed(2);
    const showTimeTick = typeof timeProgressPct === 'number' && timeProgressPct > 2 && timeProgressPct < 98;

    return `
      <div class="sp-velocity-rail" role="img" aria-label="${counts.done} of ${total} items completed">
        ${counts.done ? `<span class="sp-vel-seg is-done" style="width:${pct(counts.done)}%;" title="${counts.done} Done"></span>` : ''}
        ${counts.inreview ? `<span class="sp-vel-seg is-review" style="width:${pct(counts.inreview)}%;" title="${counts.inreview} In Review"></span>` : ''}
        ${counts.inprogress ? `<span class="sp-vel-seg is-progress" style="width:${pct(counts.inprogress)}%;" title="${counts.inprogress} In Progress"></span>` : ''}
        ${counts.blocked ? `<span class="sp-vel-seg is-blocked" style="width:${pct(counts.blocked)}%;" title="${counts.blocked} Blocked"></span>` : ''}
        ${showTimeTick ? `<span class="sp-vel-pace-tick" style="left:${timeProgressPct}%;" title="Elapsed cycle time: ${timeProgressPct}%"></span>` : ''}
      </div>
    `;
  },

  // ── Add Existing Tasks Modal ──
  openAddExistingTasksModal(sprintId) {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    const validSprintIds = new Set((AppState.sprints || []).map(s => s.id));
    const availableTasks = AppState.tasks.filter(t => {
      if (t.status === 'done') return false;
      const effectiveSprintId = (t.sprintId && validSprintIds.has(t.sprintId)) ? t.sprintId : null;
      return effectiveSprintId !== sprintId;
    });
    const showProjectFilter = (AppState.projects || []).length > 1;

    const modalBody = `
      <div id="add-existing-tasks-container">
        <div class="sp-picker-filters">
          <div class="sp-picker-search-wrap">
            <label for="add-task-search" class="sr-only">Search work items</label>
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="text" id="add-task-search" class="form-input" placeholder="Search by title or key...">
          </div>
          ${showProjectFilter ? `
            <select id="add-task-filter-project" class="form-select" aria-label="Filter by project">
              <option value="">All projects</option>
              ${AppState.projects.map(p => `<option value="${p.id}">${Utils.escapeHTML(p.name)} (${p.key})</option>`).join('')}
            </select>
          ` : ''}
          <select id="add-task-filter-status" class="form-select" aria-label="Filter by status">
            <option value="">All open statuses</option>
            <option value="backlog">Backlog</option>
            <option value="todo">To Do</option>
            <option value="inprogress">In Progress</option>
            <option value="inreview">In Review</option>
            <option value="blocked">Blocked</option>
          </select>
          <select id="add-task-filter-assignment" class="form-select" aria-label="Filter by sprint assignment">
            <option value="">All items</option>
            <option value="unassigned" selected>Unassigned (Backlog)</option>
            <option value="other">In other sprints</option>
          </select>
        </div>

        <div class="sp-picker-subbar">
          <label class="sp-picker-select-all">
            <input type="checkbox" id="add-task-select-all">
            <span>Select all visible</span>
          </label>
          <span id="add-task-selected-count" class="sp-picker-count">0 selected</span>
        </div>

        <div id="add-task-list" class="sp-picker-list">
          ${this._renderTaskPickerList(availableTasks, sprintId)}
        </div>
      </div>
    `;

    Modal.open({
      title: `Commit Items to ${Utils.escapeHTML(sprint.name)}`,
      body: modalBody,
      size: 'lg',
      footerButtons: [
        { text: 'Cancel', class: 'btn-secondary', onClick: () => Modal.close() },
        {
          text: 'Commit Selected Items',
          class: 'btn-primary',
          id: 'btn-confirm-add-tasks',
          onClick: () => {
            const checked = document.querySelectorAll('.add-task-checkbox:checked');
            if (checked.length === 0) {
              Toast.warning('Select at least one work item.');
              return;
            }
            const ids = Array.from(checked)
              .map(cb => cb.dataset.taskId)
              .filter(id => {
                const t = AppState.tasks.find(x => x.id === id);
                return t && t.status !== 'done';
              });
            if (ids.length === 0) {
              Toast.warning('Only tasks that are not done can be added to a sprint.');
              return;
            }
            AppState.bulkUpdateTasks(ids, { sprintId });
            Modal.close();
            Toast.success(`Committed ${ids.length} item(s) to ${sprint.name}`);
          }
        }
      ]
    });

    setTimeout(() => {
      this._attachTaskPickerListeners(sprintId);
    }, 50);
  },

  _renderTaskPickerList(tasks) {
    if (tasks.length === 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-solid fa-inbox"></i>
          <span>No work items match your current filters.</span>
        </div>
      `;
    }

    const groups = this._groupTasksByProject(tasks);
    const multiProject = groups.length > 1;

    if (!multiProject) {
      return `
        <div class="add-task-project-items">
          ${groups[0].tasks.map(task => this._renderTaskPickerRow(task)).join('')}
        </div>
      `;
    }

    return groups.map(group => {
      const p = group.project;
      const pColor = p.color || '#0057d2';
      return `
        <div class="add-task-project-group">
          <div class="add-task-project-header">
            <div class="add-task-project-header-left">
              <span class="add-task-project-dot" style="background: ${pColor};"></span>
              <span class="add-task-project-name">${Utils.escapeHTML(p.name)}</span>
              ${p.key ? `<span class="add-task-project-key">${Utils.escapeHTML(p.key)}</span>` : ''}
            </div>
            <span class="add-task-project-count">${group.tasks.length} item${group.tasks.length === 1 ? '' : 's'}</span>
          </div>
          <div class="add-task-project-items">
            ${group.tasks.map(task => this._renderTaskPickerRow(task)).join('')}
          </div>
        </div>
      `;
    }).join('');
  },

  _renderTaskPickerRow(task) {
    const typeIcon = this._getTypeIcon(task.type);
    const currentSprint = task.sprintId ? AppState.sprints.find(s => s.id === task.sprintId) : null;
    const sprintTag = currentSprint
      ? `<span class="sp-chip">${Utils.escapeHTML(currentSprint.name)}</span>`
      : `<span class="sp-pill tone-neutral">Backlog</span>`;

    return `
      <label class="add-task-row" data-task-id="${task.id}">
        <input type="checkbox" class="add-task-checkbox" data-task-id="${task.id}" data-points="${Number(task.storyPoints) || 0}">
        <span class="type-icon type-${task.type || 'task'}"><i class="fa-solid ${typeIcon}"></i></span>
        <span class="sp-mono-key">${Utils.escapeHTML(task.key)}</span>
        <span class="add-task-row-title">${Utils.escapeHTML(task.title)}</span>
        ${task.storyPoints > 0 ? `<span class="sp-pts-badge">${task.storyPoints} pts</span>` : ''}
        ${sprintTag}
      </label>
    `;
  },

  _attachTaskPickerListeners(targetSprintId) {
    const searchInput = document.getElementById('add-task-search');
    const statusFilter = document.getElementById('add-task-filter-status');
    const assignmentFilter = document.getElementById('add-task-filter-assignment');
    const projectFilter = document.getElementById('add-task-filter-project');
    const selectAllCb = document.getElementById('add-task-select-all');
    const taskList = document.getElementById('add-task-list');

    if (!searchInput || !taskList) return;

    const updateList = () => {
      const query = searchInput.value.toLowerCase().trim();
      const statusVal = statusFilter ? statusFilter.value : '';
      const assignVal = assignmentFilter ? assignmentFilter.value : '';
      const projectVal = projectFilter ? projectFilter.value : '';

      const validSprintIds = new Set((AppState.sprints || []).map(s => s.id));
      let tasks = AppState.tasks.filter(t => {
        if (t.status === 'done') return false;
        const effectiveSprintId = (t.sprintId && validSprintIds.has(t.sprintId)) ? t.sprintId : null;
        return effectiveSprintId !== targetSprintId;
      });

      if (projectVal) tasks = tasks.filter(t => t.projectId === projectVal);
      if (query) {
        tasks = tasks.filter(t =>
          (t.title && t.title.toLowerCase().includes(query)) ||
          (t.key && t.key.toLowerCase().includes(query))
        );
      }
      if (statusVal) tasks = tasks.filter(t => t.status === statusVal);
      if (assignVal === 'unassigned') {
        tasks = tasks.filter(t => !t.sprintId || !validSprintIds.has(t.sprintId));
      } else if (assignVal === 'other') {
        tasks = tasks.filter(t => t.sprintId && validSprintIds.has(t.sprintId) && t.sprintId !== targetSprintId);
      }

      taskList.innerHTML = this._renderTaskPickerList(tasks, targetSprintId);
      if (selectAllCb) selectAllCb.checked = false;

      this._updateSelectedCount();
      taskList.querySelectorAll('.add-task-checkbox').forEach(cb => {
        cb.addEventListener('change', () => this._updateSelectedCount());
      });
    };

    searchInput.addEventListener('input', updateList);
    if (statusFilter) statusFilter.addEventListener('change', updateList);
    if (assignmentFilter) assignmentFilter.addEventListener('change', updateList);
    if (projectFilter) projectFilter.addEventListener('change', updateList);

    if (selectAllCb) {
      selectAllCb.addEventListener('change', () => {
        taskList.querySelectorAll('.add-task-checkbox').forEach(cb => {
          cb.checked = selectAllCb.checked;
        });
        this._updateSelectedCount();
      });
    }

    updateList();
  },

  _updateSelectedCount() {
    const checked = Array.from(document.querySelectorAll('.add-task-checkbox:checked'));
    const count = checked.length;
    const pts = checked.reduce((sum, cb) => sum + (Number(cb.dataset.points) || 0), 0);
    const countEl = document.getElementById('add-task-selected-count');
    if (countEl) {
      countEl.textContent = pts > 0 ? `${count} selected · ${pts} pts` : `${count} selected`;
    }
  },

  startSprint(sprintId) {
    AppState.startSprint(sprintId);
  },

  /**
   * Requires 3 sequential confirmations before completing a sprint.
   * Canceling at any step aborts without closing the sprint or creating follow-up sprints.
   */
  confirmCompleteSprintThreeTimes(sprintId, onConfirmed, summaryNote = '') {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;
    const esc = Utils.escapeHTML;
    const sprintName = esc(sprint.name);

    const steps = [
      {
        title: `Confirm Complete Sprint (1 of 3)`,
        icon: 'fa-circle-question',
        tone: 'info',
        headline: `Are you sure you want to complete "${sprintName}"?`,
        detail: summaryNote || 'Closing this sprint locks its completion snapshot and transitions unfinished work.',
        confirmText: 'Yes, Continue (1/3)',
        confirmClass: 'btn-primary'
      },
      {
        title: `Confirm Complete Sprint (2 of 3)`,
        icon: 'fa-triangle-exclamation',
        tone: 'warning',
        headline: `Please confirm a second time to close "${sprintName}".`,
        detail: 'Once completed, this sprint moves to History and cannot be reopened as an active cycle.',
        confirmText: 'Yes, I\'m Sure (2/3)',
        confirmClass: 'btn-primary'
      },
      {
        title: `Final Confirmation (3 of 3)`,
        icon: 'fa-shield-halved',
        tone: 'danger',
        headline: `Final warning: Complete "${sprintName}" now?`,
        detail: 'This is confirmation 3 of 3. Click below to permanently finalize and complete this sprint.',
        confirmText: '<i class="fa-solid fa-flag-checkered"></i> Yes, Complete Sprint',
        confirmClass: 'btn-danger'
      }
    ];

    const showStep = (idx) => {
      const st = steps[idx];
      if (!st) return;

      const bodyHTML = `
        <div class="sc3-confirm">
          <div class="sc3-steps" aria-label="Confirmation step ${idx + 1} of 3">
            ${steps.map((_, i) => `
              <span class="sc3-step-dot ${i < idx ? 'is-done' : i === idx ? `is-active is-${st.tone}` : ''}">
                ${i < idx ? '<i class="fa-solid fa-check"></i>' : (i + 1)}
              </span>
              ${i < steps.length - 1 ? `<span class="sc3-step-line ${i < idx ? 'is-done' : ''}"></span>` : ''}
            `).join('')}
          </div>

          <div class="sc3-banner is-${st.tone}">
            <i class="fa-solid ${st.icon}"></i>
            <div>
              <strong>${st.headline}</strong>
              <p>${st.detail}</p>
            </div>
          </div>

          <p class="sc3-meta">Confirmation <strong>${idx + 1} of 3</strong> — you can cancel at any step to leave this sprint active.</p>
        </div>
      `;

      Modal.open({
        title: `<i class="fa-solid ${st.icon}"></i> ${st.title}`,
        body: bodyHTML,
        size: 'md',
        footerButtons: [
          {
            text: 'Cancel',
            class: 'btn-secondary',
            onClick: () => {
              Modal.close();
              if (typeof Toast !== 'undefined') {
                Toast.info('Sprint completion cancelled.');
              }
            }
          },
          {
            text: st.confirmText,
            class: st.confirmClass,
            onClick: () => {
              if (idx < steps.length - 1) {
                showStep(idx + 1);
              } else {
                Modal.close();
                if (typeof onConfirmed === 'function') onConfirmed();
              }
            }
          }
        ]
      });
    };

    showStep(0);
  },

  completeSprint(sprintId) {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    const sprintTasks = AppState.tasks.filter(t => t.sprintId === sprintId);
    const completed = sprintTasks.filter(t => t.status === 'done');
    const incomplete = sprintTasks.filter(t => t.status !== 'done');
    const nextScheduled = AppState.getNextScheduledSprint(sprintId);

    if (!nextScheduled) {
      this.openNoNextSprintWarningModal(sprintId, { isAutoExpired: false });
      return;
    }

    const plannedSprints = AppState.sprints
      .filter(s => s.status === 'planned' && s.id !== sprintId)
      .sort((a, b) => new Date(a.startDate || 0) - new Date(b.startDate || 0));

    const donePts = completed.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
    const openPts = incomplete.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);

    const bodyHTML = `
      <div class="complete-sprint-modal-body">
        <p class="sp-modal-intro">
          Review delivery outcomes for <strong>${Utils.escapeHTML(sprint.name)}</strong> before closing this cycle.
        </p>
        <div class="complete-sprint-summary-grid">
          <div class="complete-sprint-stat is-success">
            <span class="complete-sprint-stat-label"><i class="fa-solid fa-circle-check"></i> Delivered</span>
            <strong>${completed.length} <small>item${completed.length === 1 ? '' : 's'}${donePts > 0 ? ` · ${donePts} pts` : ''}</small></strong>
          </div>
          <div class="complete-sprint-stat ${incomplete.length ? 'is-warning' : ''}">
            <span class="complete-sprint-stat-label"><i class="fa-solid fa-clock-rotate-left"></i> Pending Rollover</span>
            <strong>${incomplete.length} <small>item${incomplete.length === 1 ? '' : 's'}${openPts > 0 ? ` · ${openPts} pts` : ''}</small></strong>
          </div>
        </div>

        ${incomplete.length > 0 ? `
          <div class="sp-autorollover-banner">
            <i class="fa-solid fa-arrow-right-arrow-left"></i>
            <div>
              <strong>Automatic Pending Rollover</strong>
              <span><strong>${incomplete.length}</strong> open item${incomplete.length === 1 ? '' : 's'} will carry forward into <strong>${Utils.escapeHTML(nextScheduled.name)}</strong>.</span>
            </div>
          </div>
          <div class="form-group" style="margin-top: 0.75rem;">
            <label class="form-label" for="complete-sprint-move-target">Destination for Pending Items</label>
            <select id="complete-sprint-move-target" class="form-select">
              ${plannedSprints.map(ps => `<option value="${Utils.escapeHTML(ps.id)}" ${ps.id === nextScheduled.id ? 'selected' : ''}>${Utils.escapeHTML(ps.name)} (${Utils.formatDate(ps.startDate)} → ${Utils.formatDate(ps.endDate)})</option>`).join('')}
              <option value="__backlog__">Product Backlog (Unassigned)</option>
            </select>
          </div>
        ` : `
          <div class="sp-autorollover-banner is-clean">
            <i class="fa-solid fa-trophy"></i>
            <div>
              <strong>100% Delivery Achieved</strong>
              <span>Every committed item is complete. Next up: <strong>${Utils.escapeHTML(nextScheduled.name)}</strong>.</span>
            </div>
          </div>
        `}

        <label class="sp-checkbox-row" style="margin-top: 0.75rem;">
          <input type="checkbox" id="complete-sprint-auto-start-next" checked>
          <span>Start <strong>${Utils.escapeHTML(nextScheduled.name)}</strong> immediately upon closing</span>
        </label>
      </div>
    `;

    Modal.open({
      title: `Complete Cycle: ${Utils.escapeHTML(sprint.name)}`,
      body: bodyHTML,
      size: 'md',
      footerButtons: [
        { text: 'Cancel', class: 'btn-secondary', onClick: () => Modal.close() },
        {
          text: incomplete.length > 0 ? `Complete & Rollover` : 'Complete Cycle',
          class: 'btn-primary',
          onClick: () => {
            const selectEl = document.getElementById('complete-sprint-move-target');
            const autoStartCb = document.getElementById('complete-sprint-auto-start-next');
            let targetId = nextScheduled.id;
            if (selectEl) {
              targetId = selectEl.value === '__backlog__' ? null : selectEl.value;
            }
            const forceActivateNext = autoStartCb ? autoStartCb.checked : false;
            const targetSprint = targetId ? AppState.sprints.find(s => s.id === targetId) : null;
            const note = incomplete.length > 0
              ? `<strong>${incomplete.length}</strong> pending item${incomplete.length === 1 ? '' : 's'} will roll over to <strong>${Utils.escapeHTML(targetSprint ? targetSprint.name : 'the Product Backlog')}</strong>.`
              : `All <strong>${completed.length}</strong> committed item${completed.length === 1 ? '' : 's'} are completed.`;
            this.confirmCompleteSprintThreeTimes(sprintId, () => {
              AppState.completeSprint(sprintId, targetId, { forceActivateNext });
            }, note);
          }
        }
      ]
    });
  },

  /**
   * Warning Popup Modal displayed when completing a sprint (manually or via time-based auto-close)
   * when NO upcoming sprint is scheduled to receive pending tasks.
   */
  openNoNextSprintWarningModal(sprintId, options = {}) {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    const esc = Utils.escapeHTML;
    const isAutoExpired = Boolean(options.isAutoExpired);
    const sprintTasks = AppState.tasks.filter(t => t.sprintId === sprintId);
    const completed = sprintTasks.filter(t => t.status === 'done');
    const incomplete = sprintTasks.filter(t => t.status !== 'done');
    const donePts = completed.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
    const openPts = incomplete.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);

    const suggestedNextNum = AppState.sprints.length + 1;
    const suggestedName = `Sprint ${suggestedNextNum}`;
    const previewPending = incomplete.slice(0, 4);

    const bodyHTML = `
      <div class="sp-no-sprint-warning-modal">
        <div class="sp-warning-popup-banner">
          <div class="sp-warning-popup-icon">
            <i class="fa-solid fa-triangle-exclamation"></i>
          </div>
          <div class="sp-warning-popup-copy">
            <strong>${isAutoExpired ? `Time Window Elapsed for "${esc(sprint.name)}" — No Next Sprint Scheduled` : `No Upcoming Sprint Scheduled After "${esc(sprint.name)}"`}</strong>
            <p>
              ${incomplete.length > 0
        ? `<strong>${incomplete.length} open item${incomplete.length === 1 ? '' : 's'}</strong>${openPts > 0 ? ` (${openPts} pts)` : ''} need a rollover target, or can return to the backlog.`
        : `${completed.length} item${completed.length === 1 ? '' : 's'} delivered${donePts > 0 ? ` (${donePts} pts)` : ''}. Schedule a follow-up cycle or close now.`}
            </p>
          </div>
        </div>

        <div class="complete-sprint-summary-grid">
          <div class="complete-sprint-stat is-success">
            <span class="complete-sprint-stat-label"><i class="fa-solid fa-circle-check"></i> Completed</span>
            <strong>${completed.length} <small>item${completed.length === 1 ? '' : 's'}${donePts > 0 ? ` · ${donePts} pts` : ''}</small></strong>
          </div>
          <div class="complete-sprint-stat ${incomplete.length ? 'is-warning' : ''}">
            <span class="complete-sprint-stat-label"><i class="fa-solid fa-clock-rotate-left"></i> Pending</span>
            <strong>${incomplete.length} <small>item${incomplete.length === 1 ? '' : 's'}${openPts > 0 ? ` · ${openPts} pts` : ''}</small></strong>
          </div>
        </div>

        ${previewPending.length > 0 ? `
          <div class="sp-warn-pending-box">
            <span class="sp-warn-pending-title">Pending items awaiting destination</span>
            <div class="sp-warn-pending-list">
              ${previewPending.map(t => `
                <div class="sp-warn-pending-item">
                  <span class="sp-mono-key">${esc(t.key)}</span>
                  <span class="sp-warn-pending-item-title">${esc(t.title)}</span>
                  ${t.storyPoints ? `<span class="sp-pts-badge">${t.storyPoints} pts</span>` : ''}
                </div>
              `).join('')}
              ${incomplete.length > previewPending.length ? `<div class="sp-warn-pending-more">+${incomplete.length - previewPending.length} more pending item(s)</div>` : ''}
            </div>
          </div>
        ` : ''}

        <div class="sp-quick-next-creator">
          <div class="sp-quick-next-head">
            <i class="fa-solid fa-bolt"></i>
            <span>Quick-Schedule Next Sprint${incomplete.length ? ' & Auto-Transfer Pending' : ''}</span>
          </div>
          <div class="form-row">
            <div class="form-group" style="flex: 2;">
              <label class="form-label" for="warn-next-sprint-name">Next Sprint Name</label>
              <input type="text" id="warn-next-sprint-name" class="form-input" value="${esc(suggestedName)}" placeholder="e.g. Sprint ${suggestedNextNum} — Core Delivery">
            </div>
            <div class="form-group" style="flex: 1;">
              <label class="form-label" for="warn-next-sprint-days">Duration (Days)</label>
              <input type="number" id="warn-next-sprint-days" class="form-input" value="14" min="1" max="365">
            </div>
          </div>
          <label class="sp-checkbox-row">
            <input type="checkbox" id="warn-start-immediately" checked>
            <span>Activate immediately${incomplete.length > 0 ? ` &amp; transfer ${incomplete.length} pending item${incomplete.length === 1 ? '' : 's'}` : ''}</span>
          </label>
        </div>
      </div>
    `;

    Modal.open({
      title: 'No Next Sprint Scheduled',
      body: bodyHTML,
      size: 'md',
      footerButtons: [
        {
          text: incomplete.length > 0 ? 'Move to Backlog & Close' : 'Close Cycle',
          class: 'btn-ghost sp-footer-danger-left',
          onClick: () => {
            const note = incomplete.length > 0
              ? `<strong>${incomplete.length}</strong> pending item${incomplete.length === 1 ? '' : 's'} will move to the Product Backlog.`
              : `This sprint will be marked completed with no pending items.`;
            this.confirmCompleteSprintThreeTimes(sprintId, () => {
              AppState.completeSprint(sprintId, null);
            }, note);
          }
        },
        {
          text: 'Plan Multiple...',
          class: 'btn-secondary',
          onClick: () => {
            Modal.close();
            this.openStackSprintsModal({ completeSprintIdAfterStack: sprintId });
          }
        },
        {
          text: incomplete.length > 0 ? 'Create & Transfer' : 'Create & Start Next',
          class: 'btn-primary',
          onClick: () => {
            const nameInput = document.getElementById('warn-next-sprint-name');
            const daysInput = document.getElementById('warn-next-sprint-days');
            const startNowCb = document.getElementById('warn-start-immediately');

            const nextName = (nameInput && nameInput.value.trim()) || suggestedName;
            const intervalDays = Math.max(1, Number(daysInput && daysInput.value) || 14);
            const startNow = startNowCb ? startNowCb.checked : true;
            const note = incomplete.length > 0
              ? `A new sprint <strong>"${esc(nextName)}"</strong> (${intervalDays} days) will be created and <strong>${incomplete.length}</strong> pending item${incomplete.length === 1 ? '' : 's'} will move into it.`
              : `A new sprint <strong>"${esc(nextName)}"</strong> (${intervalDays} days) will be created${startNow ? ' and activated immediately' : ''}.`;

            this.confirmCompleteSprintThreeTimes(sprintId, () => {
              const sDate = new Date();
              const eDate = new Date(sDate.getTime() + intervalDays * 86400000);

              const createdNext = AppState.createSprint({
                name: nextName,
                projectId: sprint.projectId || null,
                goal: '',
                startDate: sDate.toISOString(),
                endDate: eDate.toISOString(),
                intervalDays,
                autoSchedule: true,
                status: 'planned'
              });

              AppState.completeSprint(sprintId, createdNext.id, {
                forceActivateNext: startNow
              });
            }, note);
          }
        }
      ]
    });
  },

  // ── EXCEL / CSV IMPORT HELPERS FOR PLAN UPCOMING SPRINTS ──
  async _ensureSheetJS() {
    const ready = () => window.XLSX && typeof window.XLSX.read === 'function' && window.XLSX.utils;
    if (ready()) return window.XLSX;
    await this._loadScriptOnce('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');
    if (!ready()) throw new Error('Excel library unavailable');
    return window.XLSX;
  },

  _escapeCSVCell(value) {
    const str = String(value == null ? '' : value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  },

  _parseCSVText(text) {
    const src = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            cell += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }

    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }
    return rows;
  },

  _normalizeSpreadsheetHeader(val) {
    return String(val == null ? '' : val)
      .replace(/^\uFEFF/, '')
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  },

  _extractSprintsFromSheetRows(rawRows) {
    const nameAliases = new Set([
      'sprint name', 'sprintname', 'name', 'sprint', 'title',
      'sprint title', 'cycle', 'cycle name', 'iteration', 'iteration name'
    ]);
    const descAliases = new Set([
      'description', 'sprint description', 'desc', 'goal', 'sprint goal',
      'objective', 'notes', 'summary', 'details', 'scope'
    ]);

    const normalizedRows = (Array.isArray(rawRows) ? rawRows : []).map(r => (
      Array.isArray(r) ? r.map(c => String(c == null ? '' : c).trim()) : []
    ));

    const firstNonEmptyIdx = normalizedRows.findIndex(r => r.some(c => c.length > 0));
    if (firstNonEmptyIdx === -1) {
      return {
        items: [],
        hasHeader: false,
        skippedMissingName: 0,
        nameHeader: 'Column A',
        descHeader: 'Column B'
      };
    }

    const headerRow = normalizedRows[firstNonEmptyIdx];
    const headerNorms = headerRow.map(c => this._normalizeSpreadsheetHeader(c));
    let nameIdx = headerNorms.findIndex(h => nameAliases.has(h));
    let descIdx = headerNorms.findIndex(h => descAliases.has(h));
    const hasHeader = nameIdx !== -1 || (descIdx !== -1 && headerRow.length > 1);

    if (!hasHeader) {
      nameIdx = 0;
      descIdx = 1;
    } else if (nameIdx === -1) {
      nameIdx = descIdx === 0 ? 1 : 0;
    }

    const startIdx = hasHeader ? firstNonEmptyIdx + 1 : firstNonEmptyIdx;
    const items = [];
    let skippedMissingName = 0;

    for (let i = startIdx; i < normalizedRows.length; i++) {
      const r = normalizedRows[i];
      if (!r || !r.some(c => c.length > 0)) continue;
      const name = String(r[nameIdx] || '').trim();
      const desc = descIdx >= 0 ? String(r[descIdx] || '').trim() : '';

      if (!name) {
        if (desc) skippedMissingName++;
        continue;
      }
      items.push({ name, goal: desc });
    }

    return {
      items,
      hasHeader,
      skippedMissingName,
      nameHeader: hasHeader ? (headerRow[nameIdx] || `Column ${nameIdx + 1}`) : 'Column A',
      descHeader: hasHeader && descIdx >= 0
        ? (headerRow[descIdx] || `Column ${descIdx + 1}`)
        : (descIdx >= 0 ? 'Column B' : '')
    };
  },

  async _parseSprintImportFile(file) {
    if (!file) throw new Error('No file selected.');
    const MAX_BYTES = 10 * 1024 * 1024;
    if (file.size > MAX_BYTES) {
      throw new Error('This file is larger than 10 MB. Please upload a smaller spreadsheet.');
    }

    const fileName = file.name || 'upload';
    const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';

    if (ext === 'csv') {
      const text = await file.text();
      const rows = this._parseCSVText(text);
      return {
        fileName,
        sheets: [{ name: fileName, rows }]
      };
    }

    if (ext !== 'xlsx' && ext !== 'xls') {
      throw new Error('Unsupported file type. Please upload an .xlsx, .xls, or .csv file.');
    }

    let XLSX;
    try {
      XLSX = await this._ensureSheetJS();
    } catch (err) {
      throw new Error('Could not load the Excel reader (check your internet connection), or save your file as .csv and upload it here.');
    }

    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: false, cellFormula: false });
    const sheets = (workbook.SheetNames || [])
      .map(name => {
        const ws = workbook.Sheets[name];
        const rows = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false }) : [];
        return { name, rows };
      })
      .filter(s => Array.isArray(s.rows) && s.rows.length > 0);

    if (sheets.length === 0) {
      throw new Error('No data sheets were found in this Excel file.');
    }

    return { fileName, sheets };
  },

  async _downloadSampleSprintsExcel(baseNum = 1, triggerBtn = null) {
    const sampleRows = [
      ['Sprint Name', 'Description'],
      [`Sprint ${baseNum} — Discovery & Setup`, 'Finalize requirements, architecture, and core backlog priorities'],
      [`Sprint ${baseNum + 1} — Core Build`, 'Implement the primary workflows and integrate backend services'],
      [`Sprint ${baseNum + 2} — Integration & QA`, 'Connect edge cases, run end-to-end testing, and resolve defects'],
      [`Sprint ${baseNum + 3} — Polish & Launch`, 'Performance tuning, documentation, and release readiness']
    ];

    const originalHTML = triggerBtn ? triggerBtn.innerHTML : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Preparing sample…';
    }

    try {
      const XLSX = await this._ensureSheetJS();
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(sampleRows);
      ws['!cols'] = [{ wch: 34 }, { wch: 64 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Sprints');

      const guideRows = [
        ['How to fill out this template'],
        ['1. Keep the headers "Sprint Name" and "Description" in row 1 of the Sprints sheet.'],
        ['2. Enter one sprint per row. Sprint Name is required; Description is optional.'],
        ['3. Dates are calculated automatically in TaskForge from Stages 1 and 2 — do not add date columns unless needed.'],
        ['4. Save as .xlsx (or .csv) and upload in Stage 3 under "Import from Excel".']
      ];
      const guideWs = XLSX.utils.aoa_to_sheet(guideRows);
      guideWs['!cols'] = [{ wch: 92 }];
      XLSX.utils.book_append_sheet(wb, guideWs, 'Instructions');

      XLSX.writeFile(wb, 'sample-sprints-template.xlsx');
      if (typeof Toast !== 'undefined') Toast.success('Downloaded sample-sprints-template.xlsx');
    } catch (err) {
      console.warn('[SprintImport] SheetJS unavailable, falling back to CSV sample:', err);
      const csv = '\uFEFF' + sampleRows.map(r => r.map(c => this._escapeCSVCell(c)).join(',')).join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'sample-sprints-template.csv';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (typeof Toast !== 'undefined') Toast.info('Downloaded sample-sprints-template.csv (Excel-compatible fallback).');
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.innerHTML = originalHTML;
      }
    }
  },

  /**
   * Plan Upcoming Sprints (Stack Sprints) Modal:
   * 3-stage slideshow wizard:
   *   Stage 1: Number of days in each sprint
   *   Stage 2: Start date & project scope
   *   Stage 3: Direct entry of sprint names/descriptions OR import from Excel (.xlsx/.xls/.csv)
   */
  openStackSprintsModal(options = {}) {
    const esc = Utils.escapeHTML;
    const defaultProj = AppState.selectedProjectId || '__all_projects__';
    const completeSprintIdAfterStack = options.completeSprintIdAfterStack || null;

    let anchorDate = new Date();
    const activeAndPlanned = (AppState.sprints || [])
      .filter(s => (s.status === 'planned' || s.status === 'active') && s.id !== completeSprintIdAfterStack && s.endDate);
    if (activeAndPlanned.length > 0) {
      const maxEndMs = Math.max(...activeAndPlanned.map(s => new Date(s.endDate).getTime()).filter(n => !isNaN(n)));
      if (maxEndMs > Date.now()) {
        anchorDate = new Date(maxEndMs + 86400000);
      }
    }

    const baseNum = (AppState.sprints || []).length + 1;
    let stackItems = [
      { name: `Sprint ${baseNum} — Foundation`, goal: 'Set up the core pieces and tackle top-priority work' },
      { name: `Sprint ${baseNum + 1} — Build Features`, goal: 'Deliver the main features users will see' },
      { name: `Sprint ${baseNum + 2} — Polish & Release`, goal: 'Test, fix bugs and get ready to ship' }
    ];

    const lengthOptions = [
      { days: 7, label: '1 week', hint: '7 days · Fast feedback' },
      { days: 14, label: '2 weeks', hint: '14 days · Most popular' },
      { days: 21, label: '3 weeks', hint: '21 days · Bigger goals' },
      { days: 28, label: '4 weeks', hint: '28 days · Monthly rhythm' }
    ];

    const stages = [
      { num: 1, title: 'Sprint Length', sub: 'Days per sprint' },
      { num: 2, title: 'Start & Project', sub: 'When & where' },
      { num: 3, title: 'Names & Details', sub: 'Type or import Excel' }
    ];

    let currentStage = 1;
    let entryMode = 'manual'; // 'manual' | 'excel'
    let importStrategy = 'replace'; // 'replace' | 'append'
    let importMeta = null; // { fileName, sheets, selectedSheetIdx, hasHeader, skippedMissingName, importedItems, preImportBackup, nameHeader, descHeader }

    const parseLocalDate = (dateStr) => {
      if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        const [y, m, d] = dateStr.split('-').map(Number);
        return new Date(y, m - 1, d, 0, 0, 0, 0);
      }
      const now = new Date();
      return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    };

    const addLocalDays = (base, days) => {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, 0, 0, 0);
      d.setDate(d.getDate() + days);
      return d;
    };

    const lengthText = (days) => {
      if (days % 7 === 0) {
        const w = days / 7;
        return `${w} week${w === 1 ? '' : 's'} (${days} days)`;
      }
      return `${days} day${days === 1 ? '' : 's'}`;
    };

    const modalBody = `
      <div class="sp-stack-modal sps-v2 sps-wizard" id="sp-stack-modal-root">
        ${completeSprintIdAfterStack ? `
          <div class="sps-callout is-info">
            <i class="fa-solid fa-circle-info"></i>
            <div>
              <strong>Your current sprint will be closed</strong>
              <span>Anything not finished yet will move into the first new sprint you create, so nothing gets lost.</span>
            </div>
          </div>
        ` : ''}

        <!-- Stage Progress Stepper -->
        <nav class="sps-stepper" aria-label="Sprint planning stages">
          <div class="sps-stepper-track" aria-hidden="true">
            <div class="sps-stepper-fill" id="sps-stepper-fill" style="width: 0%;"></div>
          </div>
          ${stages.map((s, idx) => `
            <button type="button" class="sps-stage-tab ${idx === 0 ? 'is-active' : ''}" data-go-stage="${s.num}" aria-current="${idx === 0 ? 'step' : 'false'}">
              <span class="sps-stage-dot">
                <span class="sps-stage-dot-num">${s.num}</span>
                <i class="fa-solid fa-check sps-stage-dot-check" aria-hidden="true"></i>
              </span>
              <span class="sps-stage-meta">
                <strong>${s.title}</strong>
                <span>${s.sub}</span>
              </span>
            </button>
          `).join('')}
        </nav>

        <!-- Slideshow Stage Viewport -->
        <div class="sps-slides-viewport">

          <!-- STAGE 1: NUMBER OF DAYS IN EACH SPRINT -->
          <section class="sps-slide is-active" data-stage="1" aria-label="Stage 1: Sprint length">
            <header class="sps-slide-head">
              <span class="sps-stage-eyebrow">Stage 1 of 3</span>
              <h4>How many days should each sprint last?</h4>
              <p>Pick a common rhythm below or enter the exact number of days. Every sprint in this plan will share this length.</p>
            </header>

            <div class="sps-length-grid" role="radiogroup" aria-label="Sprint length presets">
              ${lengthOptions.map(o => `
                <button type="button" class="sps-length-card ${o.days === 14 ? 'is-active' : ''}" role="radio"
                  aria-checked="${o.days === 14 ? 'true' : 'false'}" data-interval-preset="${o.days}">
                  <strong>${o.label}</strong>
                  <span>${o.hint}</span>
                </button>
              `).join('')}
              <button type="button" class="sps-length-card" role="radio" aria-checked="false" data-interval-preset="custom">
                <strong>Custom</strong>
                <span>Any 1–365 days</span>
              </button>
            </div>

            <div class="sps-days-control">
              <label class="sps-days-label" for="stack-interval-days">
                <i class="fa-regular fa-clock"></i>
                <span>Exact duration per sprint</span>
              </label>
              <div class="sps-days-stepper">
                <button type="button" class="sps-days-btn" id="stack-days-minus" aria-label="Decrease sprint days by 1">
                  <i class="fa-solid fa-minus"></i>
                </button>
                <input type="number" id="stack-interval-days" class="form-input sps-days-input" value="14" min="1" max="365" inputmode="numeric">
                <button type="button" class="sps-days-btn" id="stack-days-plus" aria-label="Increase sprint days by 1">
                  <i class="fa-solid fa-plus"></i>
                </button>
                <span class="sps-days-unit">days</span>
              </div>
              <span class="sps-days-summary" id="stack-days-readout">2 weeks (14 days) per sprint</span>
            </div>
          </section>

          <!-- STAGE 2: WHEN AND FOR WHICH PROJECT? -->
          <section class="sps-slide" data-stage="2" aria-label="Stage 2: When and for which project" hidden>
            <header class="sps-slide-head">
              <span class="sps-stage-eyebrow">Stage 2 of 3</span>
              <h4>When and for which project?</h4>
              <p>Choose the start date for your first sprint and which project these sprints belong to. Subsequent sprints run back-to-back automatically.</p>
            </header>

            <div class="sps-field-grid">
              <div class="form-group">
                <label class="form-label" for="stack-anchor-start"><i class="fa-regular fa-calendar"></i> First sprint starts on</label>
                <input type="date" id="stack-anchor-start" class="form-input" value="${Utils.toDateInputValue(anchorDate)}">
                <div class="sps-quick-dates">
                  <button type="button" class="sps-mini-chip" data-quick-date="today">Today</button>
                  <button type="button" class="sps-mini-chip" data-quick-date="next-monday">Next Monday</button>
                  <button type="button" class="sps-mini-chip" data-quick-date="recommended">Recommended</button>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="stack-project"><i class="fa-regular fa-folder"></i> Project</label>
                <select id="stack-project" class="form-select">
                  <option value="__all_projects__" ${defaultProj === '__all_projects__' ? 'selected' : ''}>All projects (shared cycle)</option>
                  ${AppState.projects.map(p => `<option value="${esc(p.id)}" ${p.id === defaultProj ? 'selected' : ''}>${esc(p.name)} (${esc(p.key)})</option>`).join('')}
                </select>
                <span class="sps-field-hint">You can link tasks from the selected project — or across all projects — to these sprints.</span>
              </div>
            </div>

            <div class="sps-stage2-preview" id="stack-stage2-preview" aria-live="polite"></div>
          </section>

          <!-- STAGE 3: DIRECT ENTRY OR IMPORT FROM EXCEL -->
          <section class="sps-slide" data-stage="3" aria-label="Stage 3: Sprint names and descriptions" hidden>
            <header class="sps-slide-head">
              <span class="sps-stage-eyebrow">Stage 3 of 3</span>
              <h4>Add sprint names &amp; descriptions <span class="sps-count" id="stack-count-badge">${stackItems.length}</span></h4>
              <p>Choose whether to type your sprints directly or import their names and descriptions from an Excel spreadsheet.</p>
            </header>

            <!-- Two-option selector -->
            <div class="sps-mode-grid" role="tablist" aria-label="Choose how to enter sprints">
              <button type="button" class="sps-mode-card is-active" role="tab" id="sps-tab-manual"
                aria-selected="true" aria-controls="sps-panel-manual" data-entry-mode="manual">
                <span class="sps-mode-icon"><i class="fa-solid fa-pen-to-square"></i></span>
                <span class="sps-mode-copy">
                  <strong>Direct Entry</strong>
                  <span>Type sprint names and descriptions right here</span>
                </span>
                <span class="sps-mode-check" aria-hidden="true"><i class="fa-solid fa-circle-check"></i></span>
              </button>

              <button type="button" class="sps-mode-card" role="tab" id="sps-tab-excel"
                aria-selected="false" aria-controls="sps-panel-excel" data-entry-mode="excel">
                <span class="sps-mode-icon is-excel"><i class="fa-solid fa-file-excel"></i></span>
                <span class="sps-mode-copy">
                  <strong>Import from Excel</strong>
                  <span>Upload .xlsx, .xls, or .csv with a sample template</span>
                </span>
                <span class="sps-mode-check" aria-hidden="true"><i class="fa-solid fa-circle-check"></i></span>
              </button>
            </div>

            <!-- Option A: Direct Entry Panel -->
            <div class="sps-entry-panel" id="sps-panel-manual" role="tabpanel" aria-labelledby="sps-tab-manual">
              <div class="sps-inline-imported-note" id="sps-manual-import-note" hidden></div>
              <div id="stack-sprints-rows" class="sps-rows"></div>
              <button type="button" class="sps-add-row" id="btn-add-stack-row">
                <i class="fa-solid fa-plus"></i> Add another sprint
              </button>
            </div>

            <!-- Option B: Excel Import Panel -->
            <div class="sps-entry-panel" id="sps-panel-excel" role="tabpanel" aria-labelledby="sps-tab-excel" hidden>
              <div class="sps-template-card">
                <div class="sps-template-top">
                  <div class="sps-template-head">
                    <strong><i class="fa-solid fa-table"></i> Sample Excel Format</strong>
                    <span class="sps-template-badge">2 columns</span>
                  </div>
                  <div class="sps-template-actions">
                    <button type="button" class="btn btn-secondary btn-sm" id="btn-download-sample-excel">
                      <i class="fa-solid fa-file-arrow-down"></i> Download Sample Excel (.xlsx)
                    </button>
                  </div>
                </div>
                <p>Put <strong>Sprint Name</strong> in column A (required) and <strong>Description</strong> in column B (optional — <em>Goal</em>, <em>Notes</em>, and <em>Summary</em> headers also work). Dates are calculated automatically.</p>
                <table class="sps-mini-table" aria-label="Sample Excel columns">
                  <thead>
                    <tr><th>Sprint Name</th><th>Description</th></tr>
                  </thead>
                  <tbody>
                    <tr><td>Sprint ${baseNum} — Discovery &amp; Setup</td><td>Finalize requirements and core priorities</td></tr>
                    <tr><td>Sprint ${baseNum + 1} — Core Build</td><td>Deliver primary user workflows</td></tr>
                  </tbody>
                </table>
              </div>

              <div class="sps-import-controls">
                <span class="sps-import-label">When importing:</span>
                <div class="sps-import-strategy" role="radiogroup" aria-label="Import behavior">
                  <button type="button" class="sps-strategy-chip is-active" role="radio" aria-checked="true" data-import-strategy="replace">
                    Replace current list
                  </button>
                  <button type="button" class="sps-strategy-chip" role="radio" aria-checked="false" data-import-strategy="append">
                    Append to current list
                  </button>
                </div>
              </div>

              <div class="sps-dropzone" id="sps-excel-dropzone" tabindex="0" role="button" aria-label="Upload Excel or CSV file">
                <input type="file" id="sps-excel-file-input" accept=".xlsx,.xls,.csv" hidden>
                <div class="sps-dropzone-icon"><i class="fa-solid fa-cloud-arrow-up"></i></div>
                <div class="sps-dropzone-text">
                  <strong>Drop your Excel file here or <span class="sps-dropzone-link">browse</span></strong>
                  <span>Supports .xlsx, .xls, and .csv files up to 10 MB</span>
                </div>
              </div>

              <div class="sps-import-status" id="sps-import-status" aria-live="polite" hidden></div>
              <div class="sps-import-preview" id="sps-import-preview" hidden></div>
            </div>

            <div class="sps-summary" id="stack-summary" aria-live="polite"></div>

            <label class="sps-toggle">
              <input type="checkbox" id="stack-auto-schedule" checked>
              <span class="sps-switch" aria-hidden="true"></span>
              <span class="sps-toggle-text">
                <strong>Run these sprints automatically</strong>
                <span>Each sprint starts and ends on its dates by itself, and unfinished work moves on to the next sprint.</span>
              </span>
            </label>
          </section>

        </div>

        <!-- Hidden slide progress dots synced in footer -->
        <div id="sps-slide-dots-meta" data-current-stage="1" hidden></div>
      </div>
    `;

    const primaryLabel = (n) => completeSprintIdAfterStack
      ? `<i class="fa-solid fa-check"></i> Close current &amp; create ${n} sprint${n === 1 ? '' : 's'}`
      : `<i class="fa-solid fa-check"></i> Create ${n} sprint${n === 1 ? '' : 's'}`;

    const rootReady = () => document.getElementById('sp-stack-modal-root');

    const getIntervalValue = () => {
      const root = rootReady();
      const input = root ? root.querySelector('#stack-interval-days') : null;
      const raw = Number(input ? input.value : 14);
      return Number.isFinite(raw) ? Math.min(365, Math.max(1, Math.round(raw))) : 14;
    };

    const submitStack = () => {
      const root = rootReady();
      if (!root) return;

      if (entryMode === 'manual') {
        const currentRows = root.querySelectorAll('.sp-stack-row');
        if (currentRows.length > 0) {
          stackItems = Array.from(currentRows).map(r => ({
            name: r.querySelector('.stack-row-name')?.value || '',
            goal: r.querySelector('.stack-row-goal')?.value || ''
          }));
        }
      }

      const intervalDays = getIntervalValue();
      const anchorVal = root.querySelector('#stack-anchor-start')?.value || '';
      if (!anchorVal) {
        goToStage(2);
        Toast.warning('Please pick a start date for the first sprint.');
        root.querySelector('#stack-anchor-start')?.focus();
        return;
      }

      const projVal = root.querySelector('#stack-project')?.value || '__all_projects__';
      const autoSchedule = !!root.querySelector('#stack-auto-schedule')?.checked;
      const projectId = projVal === '__all_projects__' ? null : projVal;

      if (stackItems.length === 0) {
        Toast.warning('Add at least one sprint (or import an Excel sheet) before creating.');
        return;
      }

      const missingIdx = stackItems.findIndex(item => !String(item.name || '').trim());
      if (missingIdx !== -1) {
        setEntryMode('manual');
        const rowsContainer = root.querySelector('#stack-sprints-rows');
        const rowEl = rowsContainer ? rowsContainer.querySelector(`[data-stack-index="${missingIdx}"]`) : null;
        if (rowEl) {
          rowEl.classList.add('is-invalid');
          const nameInput = rowEl.querySelector('.stack-row-name');
          if (nameInput) {
            nameInput.focus();
            nameInput.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        }
        Toast.warning(`Sprint ${missingIdx + 1} needs a name.`);
        return;
      }

      const baseStart = parseLocalDate(anchorVal);
      const specs = stackItems.map((item, i) => {
        const sDate = addLocalDays(baseStart, i * intervalDays);
        const eDate = addLocalDays(baseStart, (i + 1) * intervalDays);
        return {
          name: item.name.trim(),
          goal: String(item.goal || '').trim(),
          projectId,
          startDate: sDate.toISOString(),
          endDate: eDate.toISOString(),
          intervalDays,
          autoSchedule,
          status: 'planned'
        };
      });

      if (completeSprintIdAfterStack && specs.length > 0) {
        const note = `Will create <strong>${specs.length}</strong> new sprint${specs.length === 1 ? '' : 's'} and move unfinished work into <strong>${esc(specs[0].name)}</strong>.`;
        this.confirmCompleteSprintThreeTimes(completeSprintIdAfterStack, () => {
          const created = AppState.createSprintStack(specs);
          if (created.length > 0) {
            AppState.completeSprint(completeSprintIdAfterStack, created[0].id, {
              forceActivateNext: true
            });
          }
        }, note);
        return;
      }

      AppState.createSprintStack(specs);
      Modal.close();
    };

    Modal.open({
      title: `<i class="fa-solid fa-calendar-plus"></i> Plan Upcoming Sprints`,
      body: modalBody,
      size: 'lg',
      footerButtons: [
        { text: 'Cancel', class: 'btn-secondary sps-btn-cancel', onClick: () => Modal.close() },
        { text: '<i class="fa-solid fa-arrow-left"></i> Back', class: 'btn-secondary sps-btn-back', onClick: () => goToStage(currentStage - 1) },
        { text: 'Next <i class="fa-solid fa-arrow-right"></i>', class: 'btn-primary sps-btn-next', onClick: () => advanceStage() },
        { text: primaryLabel(stackItems.length), class: 'btn-primary sps-btn-submit', onClick: () => submitStack() }
      ]
    });

    const root = document.getElementById('sp-stack-modal-root');
    if (!root) return;

    const stepperFill = root.querySelector('#sps-stepper-fill');
    const stageTabs = Array.from(root.querySelectorAll('[data-go-stage]'));
    const slides = Array.from(root.querySelectorAll('.sps-slide[data-stage]'));

    const intervalInput = root.querySelector('#stack-interval-days');
    const daysMinusBtn = root.querySelector('#stack-days-minus');
    const daysPlusBtn = root.querySelector('#stack-days-plus');
    const daysReadout = root.querySelector('#stack-days-readout');

    const anchorInput = root.querySelector('#stack-anchor-start');
    const projectSelect = root.querySelector('#stack-project');
    const stage2Preview = root.querySelector('#stack-stage2-preview');

    const rowsContainer = root.querySelector('#stack-sprints-rows');
    const countBadge = root.querySelector('#stack-count-badge');
    const summaryEl = root.querySelector('#stack-summary');
    const addRowBtn = root.querySelector('#btn-add-stack-row');
    const autoInput = root.querySelector('#stack-auto-schedule');
    const manualImportNote = root.querySelector('#sps-manual-import-note');

    const manualPanel = root.querySelector('#sps-panel-manual');
    const excelPanel = root.querySelector('#sps-panel-excel');
    const modeTabs = Array.from(root.querySelectorAll('[data-entry-mode]'));

    const downloadSampleBtn = root.querySelector('#btn-download-sample-excel');
    const dropzone = root.querySelector('#sps-excel-dropzone');
    const fileInput = root.querySelector('#sps-excel-file-input');
    const importStatusEl = root.querySelector('#sps-import-status');
    const importPreviewEl = root.querySelector('#sps-import-preview');
    const strategyChips = Array.from(root.querySelectorAll('[data-import-strategy]'));

    const backBtn = Modal.footerEl ? Modal.footerEl.querySelector('.sps-btn-back') : null;
    const nextBtn = Modal.footerEl ? Modal.footerEl.querySelector('.sps-btn-next') : null;
    const submitBtn = Modal.footerEl ? Modal.footerEl.querySelector('.sps-btn-submit') : null;

    // Insert compact slideshow dots indicator in modal footer
    let dotsWrap = null;
    if (Modal.footerEl) {
      dotsWrap = document.createElement('div');
      dotsWrap.className = 'sps-footer-dots';
      dotsWrap.setAttribute('aria-hidden', 'true');
      dotsWrap.innerHTML = stages.map(s => `<span class="sps-footer-dot ${s.num === 1 ? 'is-active' : ''}" data-dot-stage="${s.num}"></span>`).join('');
      const cancelBtn = Modal.footerEl.querySelector('.sps-btn-cancel');
      if (cancelBtn && cancelBtn.nextSibling) {
        Modal.footerEl.insertBefore(dotsWrap, cancelBtn.nextSibling);
      } else {
        Modal.footerEl.appendChild(dotsWrap);
      }
    }

    const syncFromDOM = () => {
      const currentRows = rowsContainer.querySelectorAll('.sp-stack-row');
      if (currentRows.length > 0 && entryMode === 'manual') {
        stackItems = Array.from(currentRows).map(r => ({
          name: r.querySelector('.stack-row-name')?.value || '',
          goal: r.querySelector('.stack-row-goal')?.value || ''
        }));
      }
    };

    const computeWindows = (items = stackItems) => {
      const intervalDays = getIntervalValue();
      const baseStart = parseLocalDate(anchorInput.value);
      return items.map((_, idx) => {
        const sDate = addLocalDays(baseStart, idx * intervalDays);
        const eDate = addLocalDays(baseStart, (idx + 1) * intervalDays);
        return {
          startLabel: Utils.formatDate(sDate.toISOString()),
          endLabel: Utils.formatDate(eDate.toISOString()),
          intervalDays
        };
      });
    };

    const getSelectedProjectMeta = () => {
      const val = projectSelect.value;
      if (!val || val === '__all_projects__') {
        return { name: 'All projects', color: 'var(--sp-brand)' };
      }
      const proj = (AppState.projects || []).find(p => p.id === val);
      return proj
        ? { name: `${proj.name} (${proj.key})`, color: proj.color || 'var(--sp-brand)' }
        : { name: 'All projects', color: 'var(--sp-brand)' };
    };

    const setActiveLengthCard = (days) => {
      const matchesPreset = [7, 14, 21, 28].includes(days);
      root.querySelectorAll('[data-interval-preset]').forEach(card => {
        const preset = card.dataset.intervalPreset;
        const active = matchesPreset ? preset === String(days) : preset === 'custom';
        card.classList.toggle('is-active', active);
        card.setAttribute('aria-checked', active ? 'true' : 'false');
      });
    };

    const updateDaysUI = () => {
      const raw = Number(intervalInput.value);
      const valid = Number.isFinite(raw) && raw >= 1 && raw <= 365;
      const days = valid ? Math.round(raw) : 14;
      setActiveLengthCard(valid ? days : 'custom');
      if (daysReadout) {
        daysReadout.textContent = valid
          ? `${lengthText(days)} per sprint`
          : 'Enter a whole number between 1 and 365';
        daysReadout.classList.toggle('is-error', !valid);
      }
      renderStage2Preview();
      if (currentStage === 3) {
        updateWindowBadgesOnly();
        renderImportPreview();
      }
    };

    const renderStage2Preview = () => {
      if (!stage2Preview) return;
      const intervalDays = getIntervalValue();
      const baseStart = parseLocalDate(anchorInput.value);
      const firstEnd = addLocalDays(baseStart, intervalDays);
      const proj = getSelectedProjectMeta();
      const dateStr = anchorInput.value
        ? `${Utils.formatDate(baseStart.toISOString())} – ${Utils.formatDate(firstEnd.toISOString())}`
        : 'Pick a start date above';

      stage2Preview.innerHTML = `
        <div class="sps-preview-pill">
          <i class="fa-regular fa-clock"></i>
          <div>
            <span>Sprint length</span>
            <strong>${esc(lengthText(intervalDays))}</strong>
          </div>
        </div>
        <div class="sps-preview-pill">
          <i class="fa-regular fa-calendar-check"></i>
          <div>
            <span>First sprint window</span>
            <strong>${esc(dateStr)}</strong>
          </div>
        </div>
        <div class="sps-preview-pill">
          <span class="sps-proj-dot" style="background:${esc(proj.color)};"></span>
          <div>
            <span>Project scope</span>
            <strong>${esc(proj.name)}</strong>
          </div>
        </div>
      `;
    };

    const renderSummary = () => {
      const windows = computeWindows();
      const n = stackItems.length;
      if (countBadge) countBadge.textContent = String(n);
      if (submitBtn) submitBtn.innerHTML = primaryLabel(n);
      if (!summaryEl) return;

      if (n === 0) {
        summaryEl.innerHTML = `
          <i class="fa-solid fa-circle-info"></i>
          <span>No sprints added yet. Type a sprint in Direct Entry or upload an Excel file above.</span>
        `;
        return;
      }

      const first = windows[0];
      const last = windows[windows.length - 1];
      const proj = getSelectedProjectMeta();
      summaryEl.innerHTML = `
        <i class="fa-solid fa-wand-magic-sparkles"></i>
        <span>
          You're planning <strong>${n} sprint${n === 1 ? '' : 's'}</strong> of
          <strong>${esc(lengthText(first.intervalDays))}</strong> each for
          <strong>${esc(proj.name)}</strong>, running from
          <strong>${esc(first.startLabel)}</strong> to <strong>${esc(last.endLabel)}</strong>.
          ${autoInput && autoInput.checked ? 'They will start and finish automatically.' : 'You will start and finish each sprint yourself.'}
        </span>
      `;
    };

    const renderManualImportNote = () => {
      if (!manualImportNote) return;
      if (!importMeta || !importMeta.importedItems || !importMeta.importedItems.length) {
        manualImportNote.hidden = true;
        manualImportNote.innerHTML = '';
        return;
      }
      manualImportNote.hidden = false;
      manualImportNote.innerHTML = `
        <i class="fa-solid fa-file-excel"></i>
        <span>Loaded <strong>${importMeta.importedItems.length}</strong> sprint${importMeta.importedItems.length === 1 ? '' : 's'} from <strong>${esc(importMeta.fileName)}</strong> (${importStrategy === 'append' ? 'appended' : 'replaced'}). You can edit them directly below.</span>
        <button type="button" class="sps-link-btn" id="btn-jump-excel-tab">Import options</button>
      `;
      const jumpBtn = manualImportNote.querySelector('#btn-jump-excel-tab');
      if (jumpBtn) jumpBtn.addEventListener('click', () => setEntryMode('excel'));
    };

    const renderRows = () => {
      const windows = computeWindows();
      rowsContainer.innerHTML = stackItems.map((item, idx) => {
        const w = windows[idx];
        return `
          <div class="sp-stack-row sps-row" data-stack-index="${idx}">
            <span class="sps-row-num" aria-hidden="true">${idx + 1}</span>
            <div class="sps-row-fields">
              <div class="sps-row-top">
                <label class="sr-only" for="stack-row-name-${idx}">Sprint ${idx + 1} name</label>
                <input type="text" id="stack-row-name-${idx}" class="form-input stack-row-name" value="${esc(item.name)}" placeholder="e.g. Sprint ${baseNum + idx} — Checkout redesign" required>
                <span class="sps-row-dates" data-stack-window="${idx}">
                  <i class="fa-regular fa-calendar"></i> ${esc(w.startLabel)} – ${esc(w.endLabel)}
                </span>
              </div>
              <label class="sr-only" for="stack-row-goal-${idx}">Sprint ${idx + 1} description</label>
              <input type="text" id="stack-row-goal-${idx}" class="form-input stack-row-goal" value="${esc(item.goal)}" placeholder="Description or goal for this sprint (optional)">
            </div>
            <button type="button" class="sps-row-remove" data-remove-stack-idx="${idx}"
              title="${stackItems.length <= 1 ? 'You need at least one sprint' : 'Remove this sprint'}"
              aria-label="Remove sprint ${idx + 1}" ${stackItems.length <= 1 ? 'disabled' : ''}>
              <i class="fa-regular fa-trash-can"></i>
            </button>
          </div>
        `;
      }).join('');

      rowsContainer.querySelectorAll('.stack-row-name').forEach(input => {
        input.addEventListener('input', () => input.closest('.sp-stack-row')?.classList.remove('is-invalid'));
      });

      rowsContainer.querySelectorAll('[data-remove-stack-idx]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (stackItems.length <= 1) return;
          syncFromDOM();
          const idx = Number(btn.dataset.removeStackIdx);
          stackItems.splice(idx, 1);
          renderRows();
        });
      });

      renderManualImportNote();
      renderSummary();
    };

    const updateWindowBadgesOnly = () => {
      const windows = computeWindows();
      rowsContainer.querySelectorAll('.sp-stack-row').forEach((row, idx) => {
        const w = windows[idx];
        if (!w) return;
        const badge = row.querySelector('[data-stack-window]');
        if (badge) badge.innerHTML = `<i class="fa-regular fa-calendar"></i> ${esc(w.startLabel)} – ${esc(w.endLabel)}`;
      });
      renderSummary();
    };

    const setImportStatus = (tone, messageHTML) => {
      if (!importStatusEl) return;
      if (!messageHTML) {
        importStatusEl.hidden = true;
        importStatusEl.innerHTML = '';
        importStatusEl.className = 'sps-import-status';
        return;
      }
      importStatusEl.hidden = false;
      importStatusEl.className = `sps-import-status is-${tone}`;
      importStatusEl.innerHTML = messageHTML;
    };

    const applyImportedSheet = (sheetIdx) => {
      if (!importMeta || !importMeta.sheets[sheetIdx]) return;
      const sheet = importMeta.sheets[sheetIdx];
      const parsed = this._extractSprintsFromSheetRows(sheet.rows);

      if (parsed.items.length === 0) {
        importMeta.selectedSheetIdx = sheetIdx;
        importMeta.importedItems = [];
        importMeta.hasHeader = parsed.hasHeader;
        importMeta.skippedMissingName = parsed.skippedMissingName;
        setImportStatus('warning', `<i class="fa-solid fa-triangle-exclamation"></i><span>No sprints with a name were found in <strong>${esc(sheet.name)}</strong>. Check that column A contains sprint names or try another sheet.</span>`);
        renderImportPreview();
        return;
      }

      importMeta.selectedSheetIdx = sheetIdx;
      importMeta.importedItems = parsed.items;
      importMeta.hasHeader = parsed.hasHeader;
      importMeta.skippedMissingName = parsed.skippedMissingName;
      importMeta.nameHeader = parsed.nameHeader;
      importMeta.descHeader = parsed.descHeader;

      const backup = importMeta.preImportBackup || [];
      stackItems = importStrategy === 'append'
        ? [...backup.map(x => ({ ...x })), ...parsed.items.map(x => ({ ...x }))]
        : parsed.items.map(x => ({ ...x }));

      const warnBits = [];
      if (!parsed.hasHeader) warnBits.push('no header row detected, used columns A &amp; B');
      if (parsed.skippedMissingName > 0) warnBits.push(`${parsed.skippedMissingName} row${parsed.skippedMissingName === 1 ? '' : 's'} skipped for missing name`);

      setImportStatus(
        'success',
        `<i class="fa-solid fa-circle-check"></i><span>Imported <strong>${parsed.items.length} sprint${parsed.items.length === 1 ? '' : 's'}</strong> from <strong>${esc(importMeta.fileName)}</strong>${warnBits.length ? ` (${warnBits.join(' · ')})` : ''}. Ready to create or fine-tune in Direct Entry.</span>`
      );

      renderRows();
      renderImportPreview();
    };

    const renderImportPreview = () => {
      if (!importPreviewEl) return;
      if (!importMeta) {
        importPreviewEl.hidden = true;
        importPreviewEl.innerHTML = '';
        return;
      }

      const activeItems = importMeta.importedItems || [];
      const sheetOptions = importMeta.sheets.length > 1
        ? `<label class="sps-sheet-picker">
            <span>Sheet:</span>
            <select id="sps-sheet-select" class="form-select">
              ${importMeta.sheets.map((s, idx) => `<option value="${idx}" ${idx === importMeta.selectedSheetIdx ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
          </label>`
        : '';

      const previewWindows = computeWindows(activeItems);
      const startOffset = importStrategy === 'append' ? (importMeta.preImportBackup || []).length : 0;
      const offsetWindows = computeWindows(stackItems);

      importPreviewEl.hidden = false;
      importPreviewEl.innerHTML = `
        <div class="sps-preview-head">
          <div class="sps-preview-file">
            <i class="fa-solid fa-file-excel"></i>
            <strong>${esc(importMeta.fileName)}</strong>
            <span class="sps-count">${activeItems.length}</span>
          </div>
          <div class="sps-preview-actions">
            ${sheetOptions}
            <button type="button" class="btn btn-secondary btn-sm" id="btn-review-in-manual">
              <i class="fa-solid fa-pen"></i> Edit in Direct Entry
            </button>
            <button type="button" class="btn btn-ghost btn-sm" id="btn-undo-excel-import" title="Remove imported sprints and restore previous list">
              <i class="fa-solid fa-rotate-left"></i> Undo Import
            </button>
          </div>
        </div>
        ${activeItems.length > 0 ? `
          <div class="sps-preview-table-wrap">
            <table class="sps-preview-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Sprint Name</th>
                  <th>Description</th>
                  <th>Scheduled Dates</th>
                </tr>
              </thead>
              <tbody>
                ${activeItems.map((item, idx) => {
                  const w = offsetWindows[startOffset + idx] || previewWindows[idx];
                  return `
                    <tr>
                      <td class="is-num">${startOffset + idx + 1}</td>
                      <td class="is-name">${esc(item.name)}</td>
                      <td class="is-desc">${item.goal ? esc(item.goal) : '<span class="sps-muted">—</span>'}</td>
                      <td class="is-dates">${w ? `${esc(w.startLabel)} – ${esc(w.endLabel)}` : ''}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        ` : ''}
      `;

      const sheetSelect = importPreviewEl.querySelector('#sps-sheet-select');
      if (sheetSelect) {
        sheetSelect.addEventListener('change', () => applyImportedSheet(Number(sheetSelect.value) || 0));
      }

      const reviewBtn = importPreviewEl.querySelector('#btn-review-in-manual');
      if (reviewBtn) {
        reviewBtn.addEventListener('click', () => setEntryMode('manual'));
      }

      const undoBtn = importPreviewEl.querySelector('#btn-undo-excel-import');
      if (undoBtn) {
        undoBtn.addEventListener('click', () => {
          if (importMeta && Array.isArray(importMeta.preImportBackup) && importMeta.preImportBackup.length > 0) {
            stackItems = importMeta.preImportBackup.map(x => ({ ...x }));
          }
          importMeta = null;
          if (fileInput) fileInput.value = '';
          setImportStatus('info', '');
          importStatusEl.hidden = true;
          renderImportPreview();
          renderRows();
        });
      }
    };

    const handleUploadedFile = async (file) => {
      if (!file) return;
      syncFromDOM();
      const backup = importMeta && Array.isArray(importMeta.preImportBackup)
        ? importMeta.preImportBackup.map(x => ({ ...x }))
        : stackItems.map(x => ({ ...x }));

      setImportStatus('loading', `<i class="fa-solid fa-spinner fa-spin"></i><span>Reading <strong>${esc(file.name)}</strong>…</span>`);
      dropzone.classList.add('is-busy');

      try {
        const parsedBook = await this._parseSprintImportFile(file);
        if (!root.isConnected) return;
        // Prefer a sheet named "Sprints" or the first sheet containing valid sprint rows
        let bestIdx = 0;
        const sprintsTabIdx = parsedBook.sheets.findIndex(s => s.name.trim().toLowerCase() === 'sprints');
        if (sprintsTabIdx !== -1 && this._extractSprintsFromSheetRows(parsedBook.sheets[sprintsTabIdx].rows).items.length > 0) {
          bestIdx = sprintsTabIdx;
        } else {
          const firstValidIdx = parsedBook.sheets.findIndex(s => this._extractSprintsFromSheetRows(s.rows).items.length > 0);
          if (firstValidIdx !== -1) bestIdx = firstValidIdx;
        }

        importMeta = {
          fileName: parsedBook.fileName,
          sheets: parsedBook.sheets,
          selectedSheetIdx: bestIdx,
          importedItems: [],
          hasHeader: true,
          skippedMissingName: 0,
          preImportBackup: backup
        };
        applyImportedSheet(bestIdx);
      } catch (err) {
        console.warn('[SprintImport] Failed to parse uploaded spreadsheet:', err);
        setImportStatus('error', `<i class="fa-solid fa-circle-exclamation"></i><span>${esc(err.message || 'Could not read that file. Please try the sample Excel template.')}</span>`);
      } finally {
        dropzone.classList.remove('is-busy');
        if (fileInput) fileInput.value = '';
      }
    };

    const setEntryMode = (mode) => {
      if (mode !== 'manual' && mode !== 'excel') return;
      if (entryMode === 'manual' && mode === 'excel') {
        syncFromDOM();
      }
      entryMode = mode;

      modeTabs.forEach(tab => {
        const active = tab.dataset.entryMode === mode;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      });

      if (manualPanel) manualPanel.hidden = mode !== 'manual';
      if (excelPanel) excelPanel.hidden = mode !== 'excel';

      if (mode === 'manual') {
        renderRows();
      } else {
        renderImportPreview();
        renderSummary();
      }
    };

    const updateStageUI = (direction = 'none') => {
      const pct = ((currentStage - 1) / (stages.length - 1)) * 100;
      if (stepperFill) stepperFill.style.width = `${pct}%`;

      stageTabs.forEach(tab => {
        const st = Number(tab.dataset.goStage);
        const isActive = st === currentStage;
        const isDone = st < currentStage;
        tab.classList.toggle('is-active', isActive);
        tab.classList.toggle('is-done', isDone);
        tab.setAttribute('aria-current', isActive ? 'step' : 'false');
      });

      slides.forEach(slide => {
        const st = Number(slide.dataset.stage);
        const isActive = st === currentStage;
        slide.classList.remove('is-enter-next', 'is-enter-prev', 'is-active');
        if (isActive) {
          slide.hidden = false;
          // Force reflow so slide animation replays cleanly when switching stages
          void slide.offsetWidth;
          slide.classList.add('is-active');
          if (direction === 'next') slide.classList.add('is-enter-next');
          if (direction === 'prev') slide.classList.add('is-enter-prev');
        } else {
          slide.hidden = true;
        }
      });

      if (dotsWrap) {
        dotsWrap.querySelectorAll('.sps-footer-dot').forEach(dot => {
          const st = Number(dot.dataset.dotStage);
          dot.classList.toggle('is-active', st === currentStage);
          dot.classList.toggle('is-done', st < currentStage);
        });
      }

      if (backBtn) backBtn.style.display = currentStage > 1 ? '' : 'none';
      if (nextBtn) {
        nextBtn.style.display = currentStage < 3 ? '' : 'none';
        const nextLabel = currentStage === 1 ? 'Next: Start &amp; Project' : 'Next: Names &amp; Details';
        nextBtn.innerHTML = `${nextLabel} <i class="fa-solid fa-arrow-right"></i>`;
      }
      if (submitBtn) {
        submitBtn.style.display = currentStage === 3 ? '' : 'none';
        submitBtn.innerHTML = primaryLabel(stackItems.length);
      }

      if (currentStage === 2) {
        renderStage2Preview();
      } else if (currentStage === 3) {
        if (entryMode === 'manual') renderRows();
        else {
          renderImportPreview();
          renderSummary();
        }
      }

      // Scroll modal body back to top on stage change
      if (Modal.bodyEl) Modal.bodyEl.scrollTop = 0;
    };

    const validateStage = (stage) => {
      if (stage === 1) {
        const raw = Number(intervalInput.value);
        if (!Number.isFinite(raw) || raw < 1 || raw > 365 || !Number.isInteger(raw)) {
          Toast.warning('Please enter a whole number of days between 1 and 365.');
          intervalInput.focus();
          intervalInput.select();
          return false;
        }
      }
      if (stage === 2) {
        if (!anchorInput.value) {
          Toast.warning('Please choose a start date for the first sprint.');
          anchorInput.focus();
          return false;
        }
      }
      return true;
    };

    const goToStage = (target) => {
      const next = Math.min(3, Math.max(1, Number(target) || 1));
      if (next === currentStage) return;
      if (next > currentStage) {
        for (let s = currentStage; s < next; s++) {
          if (!validateStage(s)) return;
        }
      }
      if (currentStage === 3) syncFromDOM();
      const dir = next > currentStage ? 'next' : 'prev';
      currentStage = next;
      updateStageUI(dir);
    };

    const advanceStage = () => {
      if (!validateStage(currentStage)) return;
      if (currentStage < 3) goToStage(currentStage + 1);
    };

    // ── Event Bindings ──
    stageTabs.forEach(tab => {
      tab.addEventListener('click', () => goToStage(Number(tab.dataset.goStage)));
    });

    // Stage 1: Length cards & days stepper
    root.querySelectorAll('[data-interval-preset]').forEach(card => {
      card.addEventListener('click', () => {
        const preset = card.dataset.intervalPreset;
        if (preset === 'custom') {
          setActiveLengthCard(-1);
          intervalInput.focus();
          intervalInput.select();
        } else {
          intervalInput.value = String(Number(preset) || 14);
          updateDaysUI();
        }
      });
    });

    intervalInput.addEventListener('input', updateDaysUI);
    intervalInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        advanceStage();
      }
    });

    if (daysMinusBtn) {
      daysMinusBtn.addEventListener('click', () => {
        const next = Math.max(1, getIntervalValue() - 1);
        intervalInput.value = String(next);
        updateDaysUI();
      });
    }
    if (daysPlusBtn) {
      daysPlusBtn.addEventListener('click', () => {
        const next = Math.min(365, getIntervalValue() + 1);
        intervalInput.value = String(next);
        updateDaysUI();
      });
    }

    // Stage 2: Date, quick chips, project
    anchorInput.addEventListener('change', () => {
      renderStage2Preview();
      if (currentStage === 3) {
        updateWindowBadgesOnly();
        renderImportPreview();
      }
    });
    anchorInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        advanceStage();
      }
    });
    projectSelect.addEventListener('change', () => {
      renderStage2Preview();
      renderSummary();
    });

    root.querySelectorAll('[data-quick-date]').forEach(chip => {
      chip.addEventListener('click', () => {
        const kind = chip.dataset.quickDate;
        const today = new Date();
        let chosen = anchorDate;
        if (kind === 'today') {
          chosen = today;
        } else if (kind === 'next-monday') {
          const day = today.getDay();
          const daysUntilMon = day === 0 ? 1 : (8 - day);
          chosen = addLocalDays(today, daysUntilMon);
        }
        anchorInput.value = Utils.toDateInputValue(chosen);
        renderStage2Preview();
      });
    });

    // Stage 3: Mode switcher (Direct Entry vs Import from Excel)
    modeTabs.forEach(tab => {
      tab.addEventListener('click', () => setEntryMode(tab.dataset.entryMode));
    });

    if (autoInput) autoInput.addEventListener('change', renderSummary);

    if (addRowBtn) {
      addRowBtn.addEventListener('click', () => {
        syncFromDOM();
        const nextIdx = stackItems.length;
        stackItems.push({ name: `Sprint ${baseNum + nextIdx}`, goal: '' });
        renderRows();
        const nameInputs = rowsContainer.querySelectorAll('.stack-row-name');
        if (nameInputs.length > 0) {
          const last = nameInputs[nameInputs.length - 1];
          last.focus();
          last.select();
          last.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      });
    }

    // Stage 3 Excel: Sample download
    if (downloadSampleBtn) {
      downloadSampleBtn.addEventListener('click', () => {
        this._downloadSampleSprintsExcel(baseNum, downloadSampleBtn);
      });
    }

    // Stage 3 Excel: Replace vs Append toggle
    strategyChips.forEach(chip => {
      chip.addEventListener('click', () => {
        importStrategy = chip.dataset.importStrategy === 'append' ? 'append' : 'replace';
        strategyChips.forEach(c => {
          const active = c.dataset.importStrategy === importStrategy;
          c.classList.toggle('is-active', active);
          c.setAttribute('aria-checked', active ? 'true' : 'false');
        });
        if (importMeta && importMeta.sheets[importMeta.selectedSheetIdx]) {
          applyImportedSheet(importMeta.selectedSheetIdx);
        }
      });
    });

    // Stage 3 Excel: Dropzone & file input
    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());
      dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      });
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        if (file) handleUploadedFile(file);
      });
      ['dragenter', 'dragover'].forEach(evtName => {
        dropzone.addEventListener(evtName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.classList.add('is-dragover');
        });
      });
      ['dragleave', 'drop'].forEach(evtName => {
        dropzone.addEventListener(evtName, (e) => {
          e.preventDefault();
          e.stopPropagation();
          dropzone.classList.remove('is-dragover');
        });
      });
      dropzone.addEventListener('drop', (e) => {
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) handleUploadedFile(file);
      });
    }

    // Initial render
    updateDaysUI();
    renderStage2Preview();
    renderRows();
    updateStageUI('none');
  },

  openCreateSprintModal() {
    const defaultProj = AppState.selectedProjectId || (AppState.projects[0] ? AppState.projects[0].id : 'proj_web');
    const defaultEnd = new Date(Date.now() + 14 * 86400000);

    const modalBody = `
      <form id="create-sprint-form">
        <div class="form-group">
          <label class="form-label" for="sprint-name">Sprint Name <span class="required">*</span></label>
          <input type="text" id="sprint-name" class="form-input" placeholder="e.g. Sprint 4 — Performance & Realtime Sync" required autofocus>
        </div>
        <div class="form-group">
          <label class="form-label" for="sprint-project">Project Scope</label>
          <select id="sprint-project" class="form-select">
            <option value="__all_projects__">All Projects (Cross-Workspace Cycle)</option>
            ${AppState.projects.map(p => `<option value="${p.id}" ${p.id === defaultProj ? 'selected' : ''}>${Utils.escapeHTML(p.name)} (${p.key})</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="sprint-goal">Sprint Goal</label>
          <textarea id="sprint-goal" class="form-textarea" placeholder="Define the primary outcome or milestone for this cycle..."></textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="sprint-start">Start Date</label>
            <input type="date" id="sprint-start" class="form-input" value="${Utils.toDateInputValue(new Date())}">
          </div>
          <div class="form-group">
            <label class="form-label" for="sprint-end">Target End Date</label>
            <input type="date" id="sprint-end" class="form-input" value="${Utils.toDateInputValue(defaultEnd)}">
          </div>
        </div>
        <label class="sp-checkbox-row" style="margin-top: 0.35rem;">
          <input type="checkbox" id="sprint-auto-schedule" checked>
          <span>Auto-open &amp; auto-close this sprint on its scheduled dates</span>
        </label>
      </form>
    `;

    Modal.open({
      title: 'Plan New Sprint',
      body: modalBody,
      size: 'md',
      footerButtons: [
        { text: 'Cancel', class: 'btn-secondary', onClick: () => Modal.close() },
        {
          text: 'Plan Multiple...',
          class: 'btn-ghost',
          onClick: () => {
            Modal.close();
            this.openStackSprintsModal();
          }
        },
        {
          text: 'Create Sprint',
          class: 'btn-primary',
          onClick: () => {
            const name = document.getElementById('sprint-name').value.trim();
            if (!name) return;

            const sprintStartVal = document.getElementById('sprint-start').value;
            const sprintEndVal = document.getElementById('sprint-end').value;
            const autoScheduleCb = document.getElementById('sprint-auto-schedule');

            const sDate = sprintStartVal ? new Date(sprintStartVal) : new Date();
            let eDate;
            if (sprintEndVal) {
              eDate = new Date(sprintEndVal);
            } else {
              eDate = new Date(sDate);
              eDate.setDate(eDate.getDate() + 14);
            }

            AppState.createSprint({
              projectId: document.getElementById('sprint-project').value === '__all_projects__'
                ? null
                : document.getElementById('sprint-project').value,
              name,
              goal: document.getElementById('sprint-goal').value.trim(),
              startDate: sDate.toISOString(),
              endDate: eDate.toISOString(),
              autoSchedule: autoScheduleCb ? autoScheduleCb.checked : true,
              status: 'planned'
            });

            Modal.close();
          }
        }
      ]
    });
  },

  openEditSprintModal(sprintId) {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    const { startMs, endMs } = AppState.getSprintWindowMs(sprint);

    const modalBody = `
      <form id="edit-sprint-form">
        <div class="form-group">
          <label class="form-label" for="edit-sprint-name">Sprint Name <span class="required">*</span></label>
          <input type="text" id="edit-sprint-name" class="form-input" value="${Utils.escapeHTML(sprint.name)}" required autofocus>
        </div>
        <div class="form-group">
          <label class="form-label" for="edit-sprint-project">Project Scope</label>
          <select id="edit-sprint-project" class="form-select">
            <option value="__all_projects__" ${!sprint.projectId ? 'selected' : ''}>All Projects (Cross-Workspace Cycle)</option>
            ${AppState.projects.map(p => `<option value="${p.id}" ${p.id === sprint.projectId ? 'selected' : ''}>${Utils.escapeHTML(p.name)} (${p.key})</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="edit-sprint-goal">Sprint Goal</label>
          <textarea id="edit-sprint-goal" class="form-textarea">${Utils.escapeHTML(sprint.goal || '')}</textarea>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="edit-sprint-start">Start Date</label>
            <input type="date" id="edit-sprint-start" class="form-input" value="${Utils.toDateInputValue(startMs)}">
          </div>
          <div class="form-group">
            <label class="form-label" for="edit-sprint-end">Target End Date</label>
            <input type="date" id="edit-sprint-end" class="form-input" value="${Utils.toDateInputValue(endMs)}">
          </div>
        </div>
        <label class="sp-checkbox-row" style="margin-top: 0.35rem;">
          <input type="checkbox" id="edit-sprint-auto-schedule" ${sprint.autoSchedule !== false ? 'checked' : ''}>
          <span>Auto-open &amp; auto-close this sprint on its scheduled dates</span>
        </label>
      </form>
    `;

    Modal.open({
      title: `Edit Sprint: ${Utils.escapeHTML(sprint.name)}`,
      body: modalBody,
      size: 'md',
      footerButtons: [
        { text: 'Cancel', class: 'btn-secondary', onClick: () => Modal.close() },
        {
          text: 'Save Changes',
          class: 'btn-primary',
          onClick: () => {
            const name = document.getElementById('edit-sprint-name').value.trim();
            if (!name) return;

            const projSelect = document.getElementById('edit-sprint-project');
            const projectId = projSelect && projSelect.value !== '__all_projects__' ? projSelect.value : null;
            const autoScheduleCb = document.getElementById('edit-sprint-auto-schedule');

            const startDateVal = document.getElementById('edit-sprint-start').value;
            const endDateVal = document.getElementById('edit-sprint-end').value;
            const existingStartHMS = Utils.formatTimeHMS(startMs);
            const existingEndHMS = Utils.formatTimeHMS(endMs);

            const updates = {
              name,
              projectId,
              goal: document.getElementById('edit-sprint-goal').value.trim(),
              startDate: startDateVal ? (Utils.combineDateAndTimeISO(startDateVal, existingStartHMS, '00:00:00') || sprint.startDate) : sprint.startDate,
              endDate: endDateVal ? (Utils.combineDateAndTimeISO(endDateVal, existingEndHMS, '23:59:59') || sprint.endDate) : sprint.endDate,
              autoSchedule: autoScheduleCb ? autoScheduleCb.checked : true
            };

            AppState.updateSprint(sprintId, updates);
            Modal.close();
            Toast.success(`Updated "${name}"`);
          }
        }
      ]
    });
  },

  // ── Main Render ──
  render(container) {
    if (!container) return;

    const esc = Utils.escapeHTML;
    const data = this._getViewData();
    const {
      selectedProjectId,
      selectedProject,
      projectSprints,
      filteredTasks,
      activeSprint,
      plannedSprints,
      completedSprints,
      activeTasks,
      backlogTasks,
      avgDeliveryPct,
      totalCompletedPts,
      bufferEntries
    } = data;

    const isAutoPilotOn = !(AppState.settings && AppState.settings.autoSprintSchedule === false);
    const hasCompleted = completedSprints.length > 0;

    // When no sprint is active, plannedSprints[0] is promoted into the hero card (avoid duplicating it below)
    const remainingPlanned = activeSprint ? plannedSprints : plannedSprints.slice(1);
    const hasPlanningContent = remainingPlanned.length > 0 || backlogTasks.length > 0;

    // Smart default tab: if planning & backlog are both empty while completed sprints exist, show history directly
    let effectiveLowerTab = this.lowerTab;
    if (!hasCompleted) {
      effectiveLowerTab = 'planning';
    } else if (!hasPlanningContent && !activeSprint && plannedSprints.length === 0) {
      effectiveLowerTab = 'history';
    } else if (effectiveLowerTab !== 'history') {
      effectiveLowerTab = 'planning';
    }

    const quickTargetSprint = activeSprint || plannedSprints[0] || null;

    // Show search bar only when there are enough entities to warrant searching
    const totalSearchableCount = activeTasks.length + backlogTasks.length + plannedSprints.length + completedSprints.length;
    const showSearch = projectSprints.length > 0 && (totalSearchableCount >= 4 || Boolean(this.searchQuery));

    container.innerHTML = `
      <div class="view-page backlog-page sp-page">
        <!-- 1. EXECUTIVE PAGE HEADER -->
        <header class="sp-page-header">
          <div class="sp-header-left">
            <div class="sp-title-row">
              <h1>Sprint Planning</h1>
              ${selectedProject ? `
                <button type="button" id="sp-reset-project-scope" class="sp-scope-pill" title="Clear project filter">
                  <span class="sp-dot" style="background:${selectedProject.color || 'var(--accent-primary)'};"></span>
                  <span>${esc(selectedProject.name)}</span>
                  <i class="fa-solid fa-xmark"></i>
                </button>
              ` : ''}
            </div>
            ${projectSprints.length === 0 ? `<p class="sp-header-sub">Plan focused iterations, prioritize backlog, and track delivery velocity.</p>` : ''}
          </div>

          ${projectSprints.length > 0 ? `
            <div class="sp-header-actions">
              ${showSearch ? `
                <div class="sp-search-field ${this.searchQuery ? 'has-value' : ''}">
                  <i class="fa-solid fa-magnifying-glass"></i>
                  <input type="text" id="sp-global-search" value="${esc(this.searchQuery)}" placeholder="Search sprints or tasks..." aria-label="Search sprints and tasks">
                  <button type="button" id="sp-clear-search" class="sp-search-clear ${this.searchQuery ? '' : 'is-hidden'}" title="Clear search">
                    <i class="fa-solid fa-xmark"></i>
                  </button>
                </div>
              ` : ''}
              <button type="button" id="btn-toggle-sprint-autopilot" class="sp-autopilot-pill ${isAutoPilotOn ? 'is-on' : 'is-off'}" title="${isAutoPilotOn ? 'Auto-Pilot enabled: automatically starts, closes, and rolls over sprints on schedule' : 'Auto-Pilot paused: sprints require manual start and completion'}">
                <span class="sp-autopilot-dot"></span>
                <span>Auto-Pilot</span>
              </button>
              <button type="button" id="btn-stack-sprints" class="btn btn-secondary btn-sm" title="Schedule multiple back-to-back sprints at once">
                <i class="fa-solid fa-calendar-days"></i>
                <span>Plan Multiple</span>
              </button>
              <button type="button" id="btn-create-sprint" class="btn ${activeSprint || plannedSprints.length > 0 ? 'btn-secondary' : 'btn-primary'} btn-sm">
                <i class="fa-solid fa-plus"></i>
                <span>New Sprint</span>
              </button>
            </div>
          ` : ''}
        </header>

        ${projectSprints.length === 0 ? `
          <!-- SCENARIO 1: NO SPRINTS SCHEDULED YET -->
          <section class="sp-empty-hero">
            <div class="sp-empty-hero-icon">
              <i class="fa-solid fa-layer-group"></i>
            </div>
            <h2>Plan your first sprint cycle</h2>
            <p>Organize work into time-boxed sprints with automatic carry-over, or plan several upcoming sprints at once.</p>
            <div class="sp-empty-actions">
              <button type="button" class="btn btn-primary" onclick="BacklogView.openCreateSprintModal()">
                <i class="fa-solid fa-plus"></i> Plan First Sprint
              </button>
              <button type="button" class="btn btn-secondary" onclick="BacklogView.openStackSprintsModal()">
                <i class="fa-solid fa-calendar-days"></i> Plan Multiple Sprints
              </button>
            </div>
          </section>

          ${backlogTasks.length > 0 ? `
            <section class="sp-solo-backlog-wrap">
              ${this._renderBacklogPoolPanel(backlogTasks, null, selectedProjectId, { showDropHint: false })}
            </section>
          ` : ''}
        ` : `
          <!-- SCENARIO 2 / 3: ACTIVE SPRINT CARD OR PROMOTED NEXT-UP / COMPLETED LAUNCHPAD -->
          <section class="sp-primary-zone" aria-label="${activeSprint ? 'Active sprint' : 'Next sprint planning'}">
            ${activeSprint
        ? this.renderActiveSprintStudio(activeSprint, activeTasks, backlogTasks.length, selectedProjectId)
        : this.renderNoActiveSprintHero(plannedSprints, filteredTasks, backlogTasks.length, completedSprints, avgDeliveryPct, selectedProjectId)}
          </section>

          ${bufferEntries.length > 0 ? this._renderBufferTasksPanel(bufferEntries, selectedProjectId) : ''}

          <!-- SCENARIO 4: ADAPTIVE LOWER WORKSPACE -->
          ${this._renderLowerWorkspace({
          activeSprint,
          remainingPlanned,
          backlogTasks,
          completedSprints,
          filteredTasks,
          hasCompleted,
          effectiveLowerTab,
          quickTargetSprint,
          avgDeliveryPct,
          totalCompletedPts,
          selectedProjectId
        })}
        `}
      </div>
    `;

    this.attachListeners(container);
  },

  // ── BUFFER TASKS PANEL (2-DAY GRACE PERIOD AFTER SPRINT END) ──
  _renderBufferTasksRowsHTML(entries, selectedProjectId = null) {
    const esc = Utils.escapeHTML;
    const matching = entries.filter(e => this._matchesQuery(e.task));
    const distinctProjects = new Set(entries.map(e => e.task.projectId).filter(Boolean));
    const showProjDot = !selectedProjectId && distinctProjects.size > 1;

    if (matching.length === 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-solid fa-magnifying-glass"></i>
          <strong>No buffer tasks match "${esc(this.searchQuery)}"</strong>
        </div>
      `;
    }

    return matching.map(({ task, sprint, endsAtMs, remainingMs }) => {
      const project = AppState.projects.find(p => p.id === task.projectId);
      const pColor = (project && project.color) || 'var(--accent-primary)';
      const isUrgent = remainingMs < 12 * 60 * 60 * 1000;
      return `
        <div class="sp-buffer-row" style="--row-proj-color:${pColor};" data-task-id="${esc(task.id)}">
          <button type="button" class="sp-row-check" data-sprint-action="toggle-done" aria-pressed="false" aria-label="Mark as done" title="Mark done (keeps a warning mark on ${esc(sprint.name)})"></button>
          <span class="planner-prio prio-${esc(task.priority)}" title="${esc(task.priority)} priority"><i class="${this._getPriorityIcon(task.priority)}"></i></span>
          <span class="type-icon type-${esc(task.type || 'task')}"><i class="fa-solid ${this._getTypeIcon(task.type)}"></i></span>
          <span class="sp-mono-key" data-sprint-action="open">${esc(task.key)}</span>
          <span class="sp-row-title" data-sprint-action="open">${esc(task.title)}</span>
          <div class="sp-row-meta">
            ${showProjDot && project ? `<span class="sp-dot" style="background:${pColor};" title="${esc(project.name)}"></span>` : ''}
            <span class="sp-buffer-countdown ${isUrgent ? 'is-urgent' : ''}" title="Buffer ends ${esc(new Date(endsAtMs).toLocaleString())}">
              <i class="fa-regular fa-hourglass-half"></i>${esc(AppState.formatBufferRemaining(remainingMs))}
            </span>
            ${task.storyPoints > 0 ? `<span class="sp-pts-badge">${task.storyPoints} pts</span>` : ''}
            ${StatusControl.pillHTML(task)}
          </div>
        </div>
      `;
    }).join('');
  },

  _renderBufferTasksPanel(entries, selectedProjectId = null) {
    const esc = Utils.escapeHTML;
    const totalPts = entries.reduce((sum, e) => sum + (Number(e.task.storyPoints) || 0), 0);
    const soonest = entries[0];

    return `
      <section class="sp-panel sp-buffer-panel" aria-label="Buffer tasks">
        <div class="sp-panel-head">
          <div class="sp-panel-title-wrap">
            <span class="sp-buffer-icon"><i class="fa-solid fa-triangle-exclamation"></i></span>
            <h3>Buffer Tasks</h3>
            <span class="sp-count-pill is-warning">${entries.length}</span>
          </div>
          <div class="sp-panel-head-right">
            ${totalPts > 0 ? `<span class="sp-muted-meta">${totalPts} pts</span><span class="sp-sep-dot"></span>` : ''}
            <span class="sp-muted-meta">Next expiry in <strong>${esc(AppState.formatBufferRemaining(soonest.remainingMs).replace(' left', ''))}</strong></span>
          </div>
        </div>
        <p class="sp-buffer-hint">
          Held for a 2-day grace period after sprint end. Complete them before the timer expires to keep an orange warning; unfinished items automatically move to the next sprint after 2 days.
        </p>
        <div class="sp-buffer-list" data-sp-refresh="buffer">
          ${this._renderBufferTasksRowsHTML(entries, selectedProjectId)}
        </div>
      </section>
    `;
  },

  _renderLowerWorkspace(ctx) {
    const {
      activeSprint,
      remainingPlanned,
      backlogTasks,
      completedSprints,
      filteredTasks,
      hasCompleted,
      effectiveLowerTab,
      quickTargetSprint,
      avgDeliveryPct,
      totalCompletedPts,
      selectedProjectId
    } = ctx;

    const plannedItemsCount = remainingPlanned.reduce(
      (sum, sp) => sum + filteredTasks.filter(t => t.sprintId === sp.id).length,
      0
    );
    const plannedPtsCount = remainingPlanned.reduce(
      (sum, sp) => sum + filteredTasks.filter(t => t.sprintId === sp.id).reduce((p, t) => p + (Number(t.storyPoints) || 0), 0),
      0
    );

    const planningBadgeCount = remainingPlanned.length + backlogTasks.length;
    const hasPlanned = remainingPlanned.length > 0;
    const hasBacklog = backlogTasks.length > 0;

    // Header bar for lower workspace: only show tabs when Completed History exists AND there is planning/active context
    const showTabs = hasCompleted && (activeSprint || hasPlanned || hasBacklog);

    const upcomingHeading = activeSprint ? 'Upcoming Sprints' : 'Later in Queue';

    let lowerBodyHTML = '';
    if (effectiveLowerTab === 'history' && hasCompleted) {
      lowerBodyHTML = `
        <div class="sp-panel sp-history-panel">
          <div class="sp-panel-head">
            <div class="sp-panel-title-wrap">
              <h3>Completed Cycles</h3>
              <span class="sp-count-pill is-success">${completedSprints.length}</span>
            </div>
            <div class="sp-history-summary">
              <span><strong>${avgDeliveryPct}%</strong> avg delivery</span>
              ${totalCompletedPts > 0 ? `<span class="sp-sep-dot"></span><span><strong>${totalCompletedPts}</strong> pts burned</span>` : ''}
            </div>
          </div>
          <div class="sp-history-grid" data-sp-refresh="history">
            ${this._renderCompletedHistoryHTML(completedSprints, filteredTasks)}
          </div>
        </div>
      `;
    } else if (hasPlanned && hasBacklog) {
      // Scenario A: Both upcoming sprints & backlog items exist -> Side-by-side planning workbench
      lowerBodyHTML = `
        <div class="sp-planning-grid">
          <div class="sp-panel sp-upcoming-panel">
            <div class="sp-panel-head">
              <div class="sp-panel-title-wrap">
                <h3>${upcomingHeading}</h3>
                <span class="sp-count-pill">${remainingPlanned.length}</span>
              </div>
              <span class="sp-muted-meta">${plannedItemsCount} item${plannedItemsCount === 1 ? '' : 's'}${plannedPtsCount > 0 ? ` · ${plannedPtsCount} pts` : ''}</span>
            </div>
            <div class="sp-upcoming-list" data-sp-refresh="upcoming">
              ${this._renderUpcomingListHTML(remainingPlanned, filteredTasks, Boolean(activeSprint))}
            </div>
          </div>

          ${this._renderBacklogPoolPanel(backlogTasks, quickTargetSprint, selectedProjectId)}
        </div>
      `;
    } else if (hasPlanned && !hasBacklog) {
      // Scenario B: Upcoming sprints exist, backlog is clear -> Give full width to upcoming pipeline + compact backlog capture/drop strip
      lowerBodyHTML = `
        <div class="sp-stack-layout">
          <div class="sp-panel sp-upcoming-panel">
            <div class="sp-panel-head">
              <div class="sp-panel-title-wrap">
                <h3>${upcomingHeading}</h3>
                <span class="sp-count-pill">${remainingPlanned.length}</span>
              </div>
              <span class="sp-muted-meta">${plannedItemsCount} item${plannedItemsCount === 1 ? '' : 's'}${plannedPtsCount > 0 ? ` · ${plannedPtsCount} pts` : ''}</span>
            </div>
            <div class="sp-upcoming-list ${remainingPlanned.length >= 2 ? 'is-grid' : ''}" data-sp-refresh="upcoming">
              ${this._renderUpcomingListHTML(remainingPlanned, filteredTasks, Boolean(activeSprint))}
            </div>
          </div>

          ${this._renderCompactBacklogCaptureBar()}
        </div>
      `;
    } else if (!hasPlanned && hasBacklog) {
      // Scenario C: Backlog items exist, no extra upcoming sprints -> Full-width crisp backlog workbench
      lowerBodyHTML = `
        <div class="sp-solo-panel-wrap">
          ${this._renderBacklogPoolPanel(backlogTasks, quickTargetSprint, selectedProjectId, { showPlanSprintHint: Boolean(activeSprint) })}
        </div>
      `;
    } else {
      // Scenario D: Both upcoming queue and backlog are clear -> Minimal single-line capture & drop bar (zero empty boxes!)
      lowerBodyHTML = this._renderCompactBacklogCaptureBar({ showPlanPrompt: Boolean(activeSprint) });
    }

    return `
      <section class="sp-lower-workspace" aria-label="Sprint pipeline and backlog">
        ${showTabs ? `
          <div class="sp-lower-bar">
            <div class="sp-segmented sp-lower-tabs" role="tablist" aria-label="Planning sections">
              <button type="button" role="tab" aria-selected="${effectiveLowerTab === 'planning'}" class="sp-seg-btn ${effectiveLowerTab === 'planning' ? 'is-active' : ''}" data-sp-lower-tab="planning">
                <i class="fa-solid fa-bars-progress"></i>
                <span>Pipeline &amp; Backlog</span>
                ${planningBadgeCount > 0 ? `<span class="sp-seg-count">${planningBadgeCount}</span>` : ''}
              </button>
              <button type="button" role="tab" aria-selected="${effectiveLowerTab === 'history'}" class="sp-seg-btn ${effectiveLowerTab === 'history' ? 'is-active' : ''}" data-sp-lower-tab="history">
                <i class="fa-solid fa-clock-rotate-left"></i>
                <span>Completed</span>
                <span class="sp-seg-count">${completedSprints.length}</span>
              </button>
            </div>
          </div>
        ` : ''}

        ${lowerBodyHTML}
      </section>
    `;
  },

  _renderCompactBacklogCaptureBar(options = {}) {
    return `
      <div class="sp-compact-backlog-bar sprint-drop-zone" data-sprint-id="">
        <div class="sp-compact-backlog-label">
          <i class="fa-solid fa-inbox"></i>
          <span>Product Backlog</span>
          <span class="sp-muted-hint">All open items scheduled · Drop here to unassign</span>
        </div>
        <form id="sp-backlog-quick-form" class="sp-compact-backlog-form">
          <input type="text" id="sp-backlog-quick-title" placeholder="Capture new backlog item... (Enter)" maxlength="160" autocomplete="off">
          <button type="submit" class="btn btn-secondary btn-sm">Add</button>
        </form>
        ${options.showPlanPrompt ? `
          <button type="button" class="btn btn-ghost btn-sm" onclick="BacklogView.openCreateSprintModal()">
            <i class="fa-regular fa-calendar-plus"></i> Queue Next Sprint
          </button>
        ` : ''}
      </div>
    `;
  },

  // ── SCENARIO 3: NO ACTIVE SPRINT HERO (PROMOTED NEXT-UP OR ALL-COMPLETED LAUNCHPAD) ──
  renderNoActiveSprintHero(plannedSprints, filteredTasks = [], unassignedCount = 0, completedSprints = [], avgDeliveryPct = 0, selectedProjectId = null) {
    const esc = Utils.escapeHTML;
    const nextSprint = plannedSprints[0] || null;

    if (!nextSprint) {
      return `
        <div class="sp-launchpad">
          <div class="sp-launchpad-copy">
            <div class="sp-launchpad-icon"><i class="fa-regular fa-flag"></i></div>
            <div class="sp-launchpad-text">
              <div class="sp-launchpad-kicker">
                <span class="sp-pill tone-neutral">No Active Cycle</span>
                ${completedSprints.length > 0 ? `<span class="sp-muted-meta">${completedSprints.length} completed · ${avgDeliveryPct}% avg delivery</span>` : ''}
              </div>
              <h2>Ready for your next sprint</h2>
              <p>Create a single sprint or schedule several back-to-back sprints to organize your backlog.</p>
            </div>
          </div>
          <div class="sp-launchpad-actions">
            <button type="button" class="btn btn-secondary btn-sm" onclick="BacklogView.openStackSprintsModal()">
              <i class="fa-solid fa-calendar-days"></i> Plan Multiple
            </button>
            <button type="button" class="btn btn-primary btn-sm" onclick="BacklogView.openCreateSprintModal()">
              <i class="fa-solid fa-plus"></i> Plan Next Sprint
            </button>
          </div>
        </div>
      `;
    }

    const nextTasks = filteredTasks
      .filter(t => t.sprintId === nextSprint.id)
      .sort((a, b) => this._sortByItemId(a, b));
    const total = nextTasks.length;
    const totalPts = nextTasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
    const sprintProject = (!selectedProjectId && nextSprint.projectId)
      ? AppState.projects.find(p => p.id === nextSprint.projectId)
      : null;

    let cycleDays = '';
    let startCountdown = 'Ready to launch';
    if (nextSprint.startDate && nextSprint.endDate) {
      const startMs = new Date(nextSprint.startDate).getTime();
      const endMs = new Date(nextSprint.endDate).getTime();
      const d = Math.max(1, Math.round((endMs - startMs) / 86400000));
      if (!isNaN(d)) cycleDays = `${d}d`;
      const daysUntil = Math.ceil((startMs - Date.now()) / 86400000);
      if (daysUntil > 0) startCountdown = `Starts in ${daysUntil}d`;
      else if (daysUntil === 0) startCountdown = 'Scheduled today';
    }

    const defaultProjectId = nextSprint.projectId || AppState.selectedProjectId || (AppState.projects[0] && AppState.projects[0].id) || '';
    const showQuickProjectSelect = !nextSprint.projectId && !selectedProjectId && (AppState.projects || []).length > 1;

    return `
      <article class="sp-active-card sp-next-hero sprint-drop-zone" data-sprint-id="${esc(nextSprint.id)}">
        <header class="sp-active-head">
          <div class="sp-active-identity">
            <div class="sp-active-badges">
              <span class="sp-pill tone-brand"><i class="fa-regular fa-circle-play"></i> Up Next</span>
              <span class="sp-pill tone-neutral">${esc(startCountdown)}</span>
              ${sprintProject ? `
                <span class="sp-chip">
                  <span class="sp-dot" style="background:${sprintProject.color || 'var(--accent-primary)'};"></span>
                  ${esc(sprintProject.name)}
                </span>
              ` : ''}
            </div>

            <h2 class="sp-sprint-title">${esc(nextSprint.name)}</h2>

            <div class="sp-meta-line">
              ${nextSprint.startDate && nextSprint.endDate ? `
                <span class="sp-meta-item">
                  <i class="fa-regular fa-calendar"></i>
                  ${Utils.formatDate(nextSprint.startDate)} – ${Utils.formatDate(nextSprint.endDate)}${cycleDays ? ` (${cycleDays})` : ''}
                </span>
              ` : ''}
              <span class="sp-meta-sep"></span>
              <span class="sp-meta-item"><strong>${total}</strong> item${total === 1 ? '' : 's'} scoped</span>
              ${totalPts > 0 ? `<span class="sp-meta-sep"></span><span class="sp-meta-item"><strong>${totalPts}</strong> pts</span>` : ''}
            </div>

            ${nextSprint.goal ? `<p class="sp-active-goal">${esc(nextSprint.goal)}</p>` : ''}
          </div>

          <div class="sp-active-actions">
            <button type="button" class="btn btn-primary btn-sm" onclick="BacklogView.startSprint('${esc(nextSprint.id)}')">
              <i class="fa-solid fa-play"></i> Start Sprint
            </button>
            ${unassignedCount > 0 ? `
              <button type="button" class="btn btn-secondary btn-sm btn-add-existing" data-sprint-id="${esc(nextSprint.id)}">
                <i class="fa-solid fa-arrow-down-short-wide"></i> Pull Backlog (${unassignedCount})
              </button>
            ` : ''}
            <button type="button" class="btn btn-secondary btn-sm" onclick="BacklogView.openSprintDetailModal('${esc(nextSprint.id)}')" title="Open cycle workspace & schedule window">
              <i class="fa-regular fa-clock"></i> Schedule
            </button>
            ${this._renderSprintOverflowMenu(nextSprint.id, { unassignedCount, isActive: false })}
          </div>
        </header>

        <div class="sp-execution-body">
          ${this._renderQuickAddComposer(nextSprint, { defaultProjectId, showQuickProjectSelect })}

          <div class="sp-stage-canvas" data-sp-refresh="nextup-items">
            ${this._renderNextUpItemsHTML(nextSprint, nextTasks, selectedProjectId)}
          </div>
        </div>
      </article>
    `;
  },

  _renderNextUpItemsHTML(sprint, tasks, selectedProjectId = null) {
    const esc = Utils.escapeHTML;
    const visible = tasks.filter(t => this._matchesQuery(t));

    if (tasks.length === 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-regular fa-square-plus"></i>
          <strong>Scope ${esc(sprint.name)} before launching</strong>
          <span>Add items above or drag tasks from the backlog below into this sprint.</span>
        </div>
      `;
    }

    if (visible.length === 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-solid fa-magnifying-glass"></i>
          <strong>No scoped items match "${esc(this.searchQuery)}"</strong>
        </div>
      `;
    }

    const distinctProjects = new Set(tasks.map(t => t.projectId).filter(Boolean));
    const showProjectChip = !sprint.projectId && !selectedProjectId && distinctProjects.size > 1;

    return `
      <div class="sp-workitem-surface">
        ${visible.map(t => this.renderActiveWorkItemRow(t, sprint.id, { showProjectChip })).join('')}
      </div>
    `;
  },

  _renderSprintOverflowMenu(sprintId, opts = {}) {
    const esc = Utils.escapeHTML;
    return `
      <div class="sp-action-menu">
        <button type="button" class="sp-icon-btn sp-menu-trigger" data-sp-menu-toggle="1" aria-haspopup="menu" aria-expanded="false" title="Sprint options">
          <i class="fa-solid fa-ellipsis"></i>
        </button>
        <div class="sp-menu-popover" role="menu">
          <button type="button" class="sp-menu-item" role="menuitem" data-sp-menu-action="window" data-sprint-id="${esc(sprintId)}">
            <i class="fa-regular fa-clock"></i>
            <span>Adjust Time Window</span>
          </button>
          <button type="button" class="sp-menu-item" role="menuitem" data-sp-menu-action="edit" data-sprint-id="${esc(sprintId)}">
            <i class="fa-solid fa-pen"></i>
            <span>Edit Sprint Details</span>
          </button>
          ${opts.unassignedCount > 0 ? `
            <button type="button" class="sp-menu-item" role="menuitem" data-sp-menu-action="pull" data-sprint-id="${esc(sprintId)}">
              <i class="fa-solid fa-arrow-down-short-wide"></i>
              <span>Pull from Backlog (${opts.unassignedCount})</span>
            </button>
          ` : ''}
          <button type="button" class="sp-menu-item" role="menuitem" data-sp-menu-action="new-task" data-sprint-id="${esc(sprintId)}">
            <i class="fa-solid fa-plus"></i>
            <span>Create Full Task</span>
          </button>
          <div class="sp-menu-divider"></div>
          <button type="button" class="sp-menu-item is-danger" role="menuitem" data-sp-menu-action="delete" data-sprint-id="${esc(sprintId)}">
            <i class="fa-regular fa-trash-can"></i>
            <span>Delete Sprint</span>
          </button>
        </div>
      </div>
    `;
  },

  _renderQuickAddComposer(sprint, opts = {}) {
    const esc = Utils.escapeHTML;
    const { defaultProjectId, showQuickProjectSelect } = opts;

    return `
      <form id="sp-active-quick-form" class="sp-composer" data-sprint-id="${esc(sprint.id)}">
        <span class="sp-composer-icon"><i class="fa-solid fa-plus"></i></span>
        <input type="text" id="sp-quick-title" placeholder="Add work item to ${esc(sprint.name)}... (Enter)" maxlength="180" autocomplete="off">
        <div class="sp-composer-controls">
          ${showQuickProjectSelect ? `
            <select id="sp-quick-project" aria-label="Project">
              ${AppState.projects.map(p => `<option value="${esc(p.id)}" ${p.id === defaultProjectId ? 'selected' : ''}>${esc(p.key || p.name)}</option>`).join('')}
            </select>
          ` : ''}
          <select id="sp-quick-priority" aria-label="Priority">
            <option value="high">High</option>
            <option value="medium" selected>Medium</option>
            <option value="low">Low</option>
            <option value="critical">Critical</option>
          </select>
          <select id="sp-quick-points" aria-label="Story points">
            <option value="0">0 pts</option>
            <option value="1">1 pt</option>
            <option value="2">2 pts</option>
            <option value="3" selected>3 pts</option>
            <option value="5">5 pts</option>
            <option value="8">8 pts</option>
          </select>
          <button type="submit" class="btn btn-primary btn-sm">Add</button>
          <button type="button" class="sp-icon-btn sp-composer-expand" onclick="TaskModal.openCreate({ sprintId: '${esc(sprint.id)}', projectId: '${esc(sprint.projectId || '')}' })" title="Open full task editor">
            <i class="fa-solid fa-up-right-from-square"></i>
          </button>
        </div>
      </form>
    `;
  },

  // ── SCENARIO 2: ACTIVE SPRINT EXECUTIVE COMMAND CARD ──
  renderActiveSprintStudio(sprint, sprintTasks, unassignedCount = 0, selectedProjectId = null) {
    const esc = Utils.escapeHTML;
    const total = sprintTasks.length;
    const doneTasks = sprintTasks.filter(t => t.status === 'done').length;
    const progress = total ? Math.round((doneTasks / total) * 100) : 0;

    const totalPoints = sprintTasks.reduce((sum, t) => sum + (Number(t.storyPoints) || 0), 0);
    const donePoints = sprintTasks.filter(t => t.status === 'done').reduce((sum, t) => sum + (Number(t.storyPoints) || 0), 0);
    const remainingPoints = Math.max(0, totalPoints - donePoints);
    const totalTracked = sprintTasks.reduce((sum, t) => sum + (Number(t.trackedTime) || 0), 0);
    const totalEstimate = sprintTasks.reduce((sum, t) => sum + (Number(t.estimate) || 0), 0);

    const breakdown = {
      todo: sprintTasks.filter(t => t.status === 'todo' || t.status === 'backlog').length,
      inprogress: sprintTasks.filter(t => t.status === 'inprogress').length,
      inreview: sprintTasks.filter(t => t.status === 'inreview').length,
      blocked: sprintTasks.filter(t => t.status === 'blocked').length,
      reviewBlocked: sprintTasks.filter(t => t.status === 'inreview' || t.status === 'blocked').length,
      done: doneTasks
    };

    let timeProgressPct = null;
    let countdownLabel = '';
    let countdownTone = 'tone-neutral';
    if (sprint.startDate && sprint.endDate) {
      const startMs = new Date(sprint.startDate).getTime();
      const endMs = new Date(sprint.endDate).getTime();
      const nowMs = Date.now();
      const span = Math.max(86400000, endMs - startMs);
      timeProgressPct = Math.min(100, Math.max(0, Math.round(((nowMs - startMs) / span) * 100)));

      const diff = Math.ceil((endMs - nowMs) / 86400000);
      countdownTone = diff < 0 ? 'tone-danger' : diff <= 3 ? 'tone-warning' : 'tone-brand';
      countdownLabel = diff > 0 ? `${diff}d left` : diff === 0 ? 'Ends today' : `${Math.abs(diff)}d overdue`;
    }

    const sprintProject = (!selectedProjectId && sprint.projectId)
      ? AppState.projects.find(p => p.id === sprint.projectId)
      : null;
    const defaultProjectId = sprint.projectId || AppState.selectedProjectId || (AppState.projects[0] && AppState.projects[0].id) || '';
    const nextScheduledSprint = AppState.getNextScheduledSprint(sprint.id);

    // Distinct projects across active sprint tasks (only offer "By Project" mode when > 1 project!)
    const distinctProjects = new Set(sprintTasks.map(t => t.projectId).filter(Boolean));
    const supportsProjectView = distinctProjects.size > 1;
    const effectiveViewMode = (this.activeViewMode === 'project' && !supportsProjectView) ? 'lanes' : this.activeViewMode;

    // Status filter pills: only show when not in Board mode and >= 2 populated status buckets exist
    const filterPills = [
      { id: 'all', label: 'All', count: total },
      { id: 'todo', label: 'To Do', count: breakdown.todo },
      { id: 'inprogress', label: 'In Progress', count: breakdown.inprogress },
      { id: 'inreview', label: 'Review / Blocked', count: breakdown.reviewBlocked },
      { id: 'done', label: 'Done', count: breakdown.done }
    ].filter(f => f.id === 'all' || f.count > 0 || this.activeStatusFilter === f.id);
    const showStatusFilters = total > 0 && effectiveViewMode !== 'board' && filterPills.length > 2;

    const showQuickProjectSelect = !sprint.projectId && !selectedProjectId && (AppState.projects || []).length > 1;

    // Scenario-adaptive KPI cards (zero empty filler columns!)
    const kpiItems = [];
    if (total > 0) {
      let paceBadge = '';
      if (typeof timeProgressPct === 'number' && timeProgressPct >= 15 && progress < 100) {
        const delta = progress - timeProgressPct;
        if (delta >= 10) paceBadge = `<span class="sp-pace-tag is-ahead">Ahead</span>`;
        else if (delta <= -20) paceBadge = `<span class="sp-pace-tag is-behind">Behind pace</span>`;
        else paceBadge = `<span class="sp-pace-tag is-ontrack">On track</span>`;
      } else if (progress === 100) {
        paceBadge = `<span class="sp-pace-tag is-ahead">Complete</span>`;
      }

      kpiItems.push({
        label: 'Completion',
        value: `${progress}%`,
        sub: `${doneTasks}/${total} items`,
        badge: paceBadge
      });

      if (totalPoints > 0) {
        kpiItems.push({
          label: 'Story Points',
          value: `${donePoints}<small>/${totalPoints}</small>`,
          sub: remainingPoints > 0 ? `${remainingPoints} pts remaining` : 'All points burned'
        });
      }

      const flowSubParts = [];
      if (breakdown.blocked > 0) flowSubParts.push(`<span class="sp-inline-danger">${breakdown.blocked} blocked</span>`);
      if (breakdown.inreview > 0) flowSubParts.push(`${breakdown.inreview} review`);
      if (flowSubParts.length === 0) flowSubParts.push(`${breakdown.todo} to do`);

      kpiItems.push({
        label: 'In Flight',
        value: `${breakdown.inprogress}`,
        subHTML: flowSubParts.join(' · ')
      });

      if (typeof timeProgressPct === 'number' || totalTracked > 0 || totalEstimate > 0) {
        const timeSub = totalTracked > 0
          ? `${Utils.formatMinutes(totalTracked)} logged`
          : (totalEstimate > 0 ? `${Utils.formatMinutes(totalEstimate)} est.` : (countdownLabel || 'Cycle progress'));
        kpiItems.push({
          label: typeof timeProgressPct === 'number' ? 'Cycle Elapsed' : 'Time Logged',
          value: typeof timeProgressPct === 'number' ? `${timeProgressPct}%` : Utils.formatMinutes(totalTracked),
          sub: timeSub
        });
      }
    }

    return `
      <article class="sp-active-card sprint-drop-zone" data-sprint-id="${esc(sprint.id)}">
        <!-- EXECUTIVE SPRINT HEADER -->
        <header class="sp-active-head">
          <div class="sp-active-identity">
            <div class="sp-active-badges">
              <span class="sp-live-pill">
                <span class="sp-live-dot"></span>
                Active Sprint
              </span>
              ${countdownLabel ? `<span class="sp-pill ${countdownTone}"><i class="fa-regular fa-clock"></i> ${esc(countdownLabel)}</span>` : ''}
              ${sprintProject ? `
                <span class="sp-chip">
                  <span class="sp-dot" style="background:${sprintProject.color || 'var(--accent-primary)'};"></span>
                  ${esc(sprintProject.name)}
                </span>
              ` : ''}
            </div>

            <h2 class="sp-sprint-title">${esc(sprint.name)}</h2>

            <div class="sp-meta-line">
              ${sprint.startDate && sprint.endDate ? `
                <span class="sp-meta-item">
                  <i class="fa-regular fa-calendar"></i>
                  ${Utils.formatDate(sprint.startDate)} – ${Utils.formatDate(sprint.endDate)}
                </span>
              ` : ''}
              ${sprint.startDate && sprint.endDate ? `<span class="sp-meta-sep"></span>` : ''}
              ${nextScheduledSprint ? `
                <span class="sp-rollover-note is-linked" title="Unfinished tasks automatically carry forward into ${esc(nextScheduledSprint.name)}">
                  <i class="fa-solid fa-arrow-right-arrow-left"></i> Rollover → ${esc(nextScheduledSprint.name)}
                </span>
              ` : `
                <button type="button" class="sp-rollover-note is-unscheduled" onclick="BacklogView.openStackSprintsModal()" title="Schedule upcoming sprint so pending items roll over cleanly">
                  <i class="fa-regular fa-calendar-plus"></i> Schedule next sprint
                </button>
              `}
            </div>

            ${sprint.goal ? `<p class="sp-active-goal">${esc(sprint.goal)}</p>` : ''}
          </div>

          <div class="sp-active-actions">
            <button type="button" class="btn btn-primary btn-sm" onclick="BacklogView.completeSprint('${esc(sprint.id)}')">
              <i class="fa-solid fa-flag-checkered"></i> Complete Sprint
            </button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="BacklogView.openSprintDetailModal('${esc(sprint.id)}')" title="Open full cycle workspace & HH:MM:SS window">
              <i class="fa-regular fa-clock"></i> Cycle Window
            </button>
            ${this._renderSprintOverflowMenu(sprint.id, { unassignedCount, isActive: true })}
          </div>
        </header>

        <!-- SCENARIO-ADAPTIVE TELEMETRY STRIP & SEGMENTED VELOCITY BAR (ONLY WHEN ITEMS EXIST) -->
        ${total > 0 ? `
          <div class="sp-telemetry-band">
            <div class="sp-kpi-strip" style="--kpi-cols: ${kpiItems.length};">
              ${kpiItems.map(item => `
                <div class="sp-kpi-item">
                  <div class="sp-kpi-top">
                    <span class="sp-kpi-label">${item.label}</span>
                    ${item.badge || ''}
                  </div>
                  <div class="sp-kpi-value-row">
                    <strong>${item.value}</strong>
                    <span>${item.subHTML || esc(item.sub || '')}</span>
                  </div>
                </div>
              `).join('')}
            </div>
            ${this._renderSegmentedBarHTML(sprintTasks, timeProgressPct)}
          </div>
        ` : ''}

        <!-- EXECUTION WORKSPACE -->
        <div class="sp-execution-body">
          ${total > 0 ? `
            <div class="sp-stage-toolbar">
              <div class="sp-stage-toolbar-left">
                <div class="sp-segmented" role="group" aria-label="View mode">
                  <button type="button" class="sp-seg-btn ${effectiveViewMode === 'lanes' ? 'is-active' : ''}" data-active-view-mode="lanes">
                    <i class="fa-solid fa-bars-staggered"></i>
                    <span>List</span>
                  </button>
                  ${supportsProjectView ? `
                    <button type="button" class="sp-seg-btn ${effectiveViewMode === 'project' ? 'is-active' : ''}" data-active-view-mode="project">
                      <i class="fa-solid fa-folder-tree"></i>
                      <span>By Project</span>
                    </button>
                  ` : ''}
                  <button type="button" class="sp-seg-btn ${effectiveViewMode === 'board' ? 'is-active' : ''}" data-active-view-mode="board">
                    <i class="fa-solid fa-table-columns"></i>
                    <span>Board</span>
                  </button>
                </div>

                ${showStatusFilters ? `
                  <div class="sp-status-pills" role="group" aria-label="Filter active sprint items">
                    ${filterPills.map(f => `
                      <button type="button" class="sp-filter-pill ${this.activeStatusFilter === f.id ? 'is-active' : ''}" data-active-status-filter="${f.id}">
                        <span>${f.label}</span>
                        <span class="sp-filter-count">${f.count}</span>
                      </button>
                    `).join('')}
                  </div>
                ` : ''}
              </div>

              ${unassignedCount > 0 ? `
                <div class="sp-stage-toolbar-right">
                  <button type="button" class="btn btn-secondary btn-sm btn-add-existing" data-sprint-id="${esc(sprint.id)}">
                    <i class="fa-solid fa-arrow-down-short-wide"></i>
                    <span>Pull Backlog (${unassignedCount})</span>
                  </button>
                </div>
              ` : ''}
            </div>
          ` : ''}

          <!-- INLINE WORK ITEM COMPOSER -->
          ${this._renderQuickAddComposer(sprint, { defaultProjectId, showQuickProjectSelect })}

          <!-- DYNAMIC EXECUTION CANVAS -->
          <div class="sp-stage-canvas" data-sp-refresh="active-canvas">
            ${this._renderActiveCanvasHTML(sprint, sprintTasks, selectedProjectId)}
          </div>
        </div>
      </article>
    `;
  },

  _renderActiveCanvasHTML(sprint, sprintTasks, selectedProjectId = null) {
    const esc = Utils.escapeHTML;

    if (sprintTasks.length === 0) {
      const validSprintIds = new Set((AppState.sprints || []).map(s => s.id));
      const unassignedCount = (AppState.tasks || []).filter(
        t => (!t.sprintId || !validSprintIds.has(t.sprintId)) && t.status !== 'done' && t.status !== 'cancelled' && (!sprint.projectId || t.projectId === sprint.projectId)
      ).length;

      return `
        <div class="sp-empty-well sprint-drop-empty">
          <i class="fa-regular fa-square-plus"></i>
          <strong>No work items in ${esc(sprint.name)} yet</strong>
          <span>Use the quick-add bar above, drag tasks from your backlog, or commit existing items.</span>
          <div class="sp-empty-actions">
            ${unassignedCount > 0 ? `
              <button type="button" class="btn btn-secondary btn-sm btn-add-existing" data-sprint-id="${esc(sprint.id)}">
                <i class="fa-solid fa-arrow-down-short-wide"></i> Pull from Backlog (${unassignedCount})
              </button>
            ` : ''}
            <button type="button" class="btn btn-primary btn-sm" onclick="TaskModal.openCreate({ sprintId: '${esc(sprint.id)}', projectId: '${esc(sprint.projectId || '')}' })">
              <i class="fa-solid fa-plus"></i> Create Task
            </button>
          </div>
        </div>
      `;
    }

    const distinctProjects = new Set(sprintTasks.map(t => t.projectId).filter(Boolean));
    const supportsProjectView = distinctProjects.size > 1;
    const effectiveViewMode = (this.activeViewMode === 'project' && !supportsProjectView) ? 'lanes' : this.activeViewMode;
    const showProjectChip = !sprint.projectId && !selectedProjectId && distinctProjects.size > 1;

    const visibleTasks = sprintTasks
      .filter(t => this._matchesQuery(t))
      .filter(t => {
        if (effectiveViewMode === 'board' || this.activeStatusFilter === 'all') return true;
        if (this.activeStatusFilter === 'todo') return t.status === 'todo' || t.status === 'backlog';
        if (this.activeStatusFilter === 'inreview') return t.status === 'inreview' || t.status === 'blocked';
        return t.status === this.activeStatusFilter;
      })
      .sort((a, b) => this._sortByItemId(a, b));

    if (visibleTasks.length === 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-solid fa-filter-circle-xmark"></i>
          <strong>No matching work items</strong>
          <span>${this.searchQuery ? `Nothing matched "${esc(this.searchQuery)}"` : 'No items match the selected status filter.'}</span>
          ${this.activeStatusFilter !== 'all' ? `<button type="button" class="btn btn-secondary btn-sm" data-reset-status-filter="1">Show All Items</button>` : ''}
        </div>
      `;
    }

    if (effectiveViewMode === 'project') {
      return this.renderActiveProjectMatrix(sprint, visibleTasks);
    }
    if (effectiveViewMode === 'board') {
      return this.renderActiveKanbanBoard(sprint, visibleTasks, { showProjectChip });
    }
    return this.renderActiveStatusSwimlanes(sprint, visibleTasks, { showProjectChip });
  },

  _renderUpcomingListHTML(plannedSprints, filteredTasks, hasActiveSprint = false) {
    const q = (this.searchQuery || '').trim().toLowerCase();
    const matchingSprints = !q
      ? plannedSprints
      : plannedSprints.filter(sprint => {
        if ((sprint.name || '').toLowerCase().includes(q) || (sprint.goal || '').toLowerCase().includes(q)) return true;
        return filteredTasks.some(t => t.sprintId === sprint.id && this._matchesQuery(t));
      });

    if (matchingSprints.length === 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-solid fa-magnifying-glass"></i>
          <strong>No upcoming sprints match "${Utils.escapeHTML(this.searchQuery)}"</strong>
        </div>
      `;
    }

    return matchingSprints
      .map((sprint, idx) => this.renderCompressedUpcomingSprint(sprint, filteredTasks.filter(t => t.sprintId === sprint.id), idx, { hasActiveSprint }))
      .join('');
  },

  _renderBacklogPoolPanel(backlogTasks, quickTargetSprint, selectedProjectId = null, options = {}) {
    const esc = Utils.escapeHTML;
    const totalPts = backlogTasks.reduce((sum, t) => sum + (Number(t.storyPoints) || 0), 0);

    return `
      <div class="sp-panel sp-backlog-panel sprint-drop-zone" data-sprint-id="">
        <div class="sp-panel-head">
          <div class="sp-panel-title-wrap">
            <h3>Product Backlog</h3>
            <span class="sp-count-pill">${backlogTasks.length}</span>
          </div>
          <div class="sp-panel-head-right">
            ${totalPts > 0 ? `<span class="sp-muted-meta">${totalPts} pts</span>` : ''}
            ${options.showPlanSprintHint ? `
              <button type="button" class="btn btn-ghost btn-sm" onclick="BacklogView.openCreateSprintModal()">
                <i class="fa-regular fa-calendar-plus"></i> Queue Next Sprint
              </button>
            ` : (options.showDropHint !== false && quickTargetSprint ? `<span class="sp-muted-hint">Drag into a sprint</span>` : '')}
          </div>
        </div>

        <form id="sp-backlog-quick-form" class="sp-backlog-composer">
          <span class="sp-composer-icon"><i class="fa-solid fa-plus"></i></span>
          <input type="text" id="sp-backlog-quick-title" placeholder="Capture backlog item... (Enter)" maxlength="160" autocomplete="off">
          <select id="sp-backlog-quick-priority" aria-label="Backlog priority">
            <option value="high">High</option>
            <option value="medium" selected>Med</option>
            <option value="low">Low</option>
            <option value="critical">Crit</option>
          </select>
          <select id="sp-backlog-quick-points" aria-label="Backlog story points">
            <option value="0">0p</option>
            <option value="1">1p</option>
            <option value="2">2p</option>
            <option value="3" selected>3p</option>
            <option value="5">5p</option>
            <option value="8">8p</option>
          </select>
          <button type="submit" class="btn btn-secondary btn-sm">Add</button>
        </form>

        <div class="sp-backlog-list" data-sp-refresh="backlog">
          ${this._renderBacklogPoolList(backlogTasks, quickTargetSprint, selectedProjectId)}
        </div>
      </div>
    `;
  },

  _renderBacklogPoolList(backlogTasks, quickTargetSprint, selectedProjectId = null) {
    const esc = Utils.escapeHTML;
    const matching = backlogTasks.filter(t => this._matchesQuery(t));

    if (matching.length === 0 && backlogTasks.length > 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-solid fa-magnifying-glass"></i>
          <strong>No backlog items match "${esc(this.searchQuery)}"</strong>
        </div>
      `;
    }

    const distinctProjects = new Set(backlogTasks.map(t => t.projectId).filter(Boolean));
    const showProjDot = !selectedProjectId && distinctProjects.size > 1;
    const shortTargetLabel = quickTargetSprint
      ? (quickTargetSprint.status === 'active' ? 'Active' : 'Next')
      : '';

    return matching.map(task => {
      const project = AppState.projects.find(p => p.id === task.projectId);
      const pColor = (project && project.color) || 'var(--accent-primary)';
      const typeIcon = this._getTypeIcon(task.type);
      const priorityIcon = this._getPriorityIcon(task.priority);

      return `
        <div class="sp-backlog-row backlog-item-row"
             style="--row-proj-color:${pColor};"
             draggable="true"
             data-task-id="${esc(task.id)}">
          <span class="sp-row-drag" title="Drag into a sprint"><i class="fa-solid fa-grip-vertical"></i></span>
          <span class="type-icon type-${esc(task.type || 'task')}"><i class="fa-solid ${typeIcon}"></i></span>
          <span class="sp-mono-key" data-sprint-action="open">${esc(task.key)}</span>
          <span class="sp-backlog-row-title" data-sprint-action="open">${esc(task.title)}</span>
          <div class="sp-backlog-row-meta">
            ${showProjDot && project ? `<span class="sp-dot" style="background:${pColor};" title="${esc(project.name)}"></span>` : ''}
            <span class="planner-prio prio-${esc(task.priority)}" title="${esc(task.priority)} priority"><i class="${priorityIcon}"></i></span>
            ${task.storyPoints > 0 ? `<span class="sp-pts-badge">${task.storyPoints}p</span>` : ''}
            ${quickTargetSprint ? `
              <button type="button"
                      class="sp-assign-btn"
                      data-quick-assign-task="${esc(task.id)}"
                      data-target-sprint-id="${esc(quickTargetSprint.id)}"
                      title="Move to ${esc(quickTargetSprint.name)}">
                <i class="fa-solid fa-arrow-turn-up"></i>
                <span>${esc(shortTargetLabel)}</span>
              </button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
  },

  _renderCompletedHistoryHTML(completedSprints, filteredTasks) {
    const q = (this.searchQuery || '').trim().toLowerCase();
    const matching = !q
      ? completedSprints
      : completedSprints.filter(sprint => {
        if ((sprint.name || '').toLowerCase().includes(q) || (sprint.goal || '').toLowerCase().includes(q)) return true;
        return filteredTasks.some(t => t.sprintId === sprint.id && this._matchesQuery(t));
      });

    if (matching.length === 0) {
      return `
        <div class="sp-empty-well is-compact">
          <i class="fa-solid fa-magnifying-glass"></i>
          <strong>No completed sprints match "${Utils.escapeHTML(this.searchQuery)}"</strong>
        </div>
      `;
    }

    return matching
      .map(sprint => this.renderCompressedCompletedSprint(sprint, filteredTasks.filter(t => t.sprintId === sprint.id)))
      .join('');
  },

  // ── MODE 1: STATUS SWIMLANES (NO EMPTY LANE CLUTTER + DRAG-REVEALED STATUS DOCK) ──
  renderActiveStatusSwimlanes(sprint, tasks, opts = {}) {
    const esc = Utils.escapeHTML;
    const allLanes = [
      {
        id: 'inprogress',
        label: 'In Progress & Review',
        accent: 'var(--status-inprogress)',
        items: tasks.filter(t => t.status === 'inprogress' || t.status === 'inreview' || t.status === 'blocked')
      },
      {
        id: 'todo',
        label: 'To Do',
        accent: 'var(--status-todo)',
        items: tasks.filter(t => t.status === 'todo' || t.status === 'backlog')
      },
      {
        id: 'done',
        label: 'Done',
        accent: 'var(--sp-success-dot)',
        collapsible: true,
        items: tasks.filter(t => t.status === 'done')
      }
    ];

    const populatedLanes = allLanes.filter(l => l.items.length > 0);
    const emptyLanes = allLanes.filter(l => l.items.length === 0);

    return `
      <div class="sp-swimlanes">
        ${populatedLanes.map(lane => {
      const pts = lane.items.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
      const isCollapsed = lane.collapsible && this.doneLaneCollapsed;
      return `
            <div class="sp-swimlane ${lane.id === 'done' ? 'is-done-lane' : ''} ${isCollapsed ? 'is-collapsed' : ''}" style="--lane-color: ${lane.accent};">
              <div class="sp-swimlane-head" ${lane.collapsible ? `data-toggle-done-lane="1" role="button" tabindex="0" aria-expanded="${!isCollapsed}"` : ''}>
                <div class="sp-swimlane-title">
                  ${lane.collapsible ? `<i class="fa-solid fa-chevron-down sp-lane-chevron"></i>` : ''}
                  <span class="sp-swimlane-dot"></span>
                  <strong>${lane.label}</strong>
                  <span class="sp-swimlane-count">${lane.items.length}</span>
                </div>
                ${pts > 0 ? `<span class="sp-swimlane-pts">${pts} pts</span>` : ''}
              </div>
              <div class="sp-swimlane-body" data-status-col="${lane.id}" data-sprint-id="${esc(sprint.id)}">
                ${lane.items.map(t => this.renderActiveWorkItemRow(t, sprint.id, opts)).join('')}
              </div>
            </div>
          `;
    }).join('')}

        ${emptyLanes.length > 0 ? `
          <div class="sp-drag-status-dock" aria-hidden="true">
            <span class="sp-drag-dock-label"><i class="fa-solid fa-arrows-up-down-left-right"></i> Drop to update status:</span>
            ${emptyLanes.map(lane => `
              <div class="sp-status-drop-chip" style="--lane-color: ${lane.accent};" data-status-col="${lane.id}" data-sprint-id="${esc(sprint.id)}">
                <span class="sp-swimlane-dot"></span>
                <span>${lane.label}</span>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </div>
    `;
  },

  // ── MODE 2: PROJECT MATRIX (MULTI-PROJECT ONLY, ZERO REDUNDANT PROJECT CHIPS) ──
  renderActiveProjectMatrix(sprint, tasks) {
    const esc = Utils.escapeHTML;
    const groups = this._groupTasksByProject(tasks);

    return `
      <div class="sp-project-matrix">
        ${groups.map(g => {
      const pColor = g.project.color || 'var(--accent-primary)';
      const grpDone = g.tasks.filter(t => t.status === 'done').length;
      const grpPct = g.tasks.length ? Math.round((grpDone / g.tasks.length) * 100) : 0;
      const grpPts = g.tasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
      return `
            <div class="sp-matrix-project-card" style="--proj-accent: ${pColor};">
              <div class="sp-matrix-project-head">
                <div class="sp-matrix-project-id">
                  <span class="sp-dot" style="background: ${pColor};"></span>
                  <strong>${esc(g.project.name)}</strong>
                  ${g.project.key ? `<span class="sp-mono-key">${esc(g.project.key)}</span>` : ''}
                </div>
                <div class="sp-matrix-project-stats">
                  <div class="sp-mini-bar"><span style="width:${grpPct}%; background:${pColor};"></span></div>
                  <span>${grpDone}/${g.tasks.length} done</span>
                  ${grpPts > 0 ? `<span class="sp-pts-badge">${grpPts} pts</span>` : ''}
                </div>
              </div>
              <div class="sp-workitem-table">
                ${g.tasks.map(t => this.renderActiveWorkItemRow(t, sprint.id, { showProjectChip: false })).join('')}
              </div>
            </div>
          `;
    }).join('')}
      </div>
    `;
  },

  // ── MODE 3: 4-COLUMN KANBAN BOARD ──
  renderActiveKanbanBoard(sprint, tasks, opts = {}) {
    const esc = Utils.escapeHTML;
    const columns = [
      {
        id: 'todo',
        title: 'To Do',
        accent: 'var(--status-todo)',
        items: tasks.filter(t => t.status === 'todo' || t.status === 'backlog')
      },
      {
        id: 'inprogress',
        title: 'In Progress',
        accent: 'var(--status-inprogress)',
        items: tasks.filter(t => t.status === 'inprogress')
      },
      {
        id: 'inreview',
        title: 'Review / Blocked',
        accent: 'var(--status-inreview)',
        items: tasks.filter(t => t.status === 'inreview' || t.status === 'blocked')
      },
      {
        id: 'done',
        title: 'Done',
        accent: 'var(--sp-success-dot)',
        items: tasks.filter(t => t.status === 'done')
      }
    ];

    return `
      <div class="sp-board-grid">
        ${columns.map(col => {
      const colPts = col.items.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
      return `
            <div class="sp-board-col" style="--col-accent: ${col.accent};">
              <div class="sp-board-col-head">
                <div class="sp-board-col-title">
                  <span class="sp-board-col-dot" style="background: ${col.accent};"></span>
                  <span>${col.title}</span>
                  <span class="sp-board-col-count">${col.items.length}</span>
                </div>
                ${colPts > 0 ? `<span class="sp-board-col-pts">${colPts} pts</span>` : ''}
              </div>
              <div class="sp-board-col-body" data-status-col="${col.id}" data-sprint-id="${esc(sprint.id)}">
                ${col.items.length
          ? col.items.map(t => this.renderBoardMiniCard(t, sprint.id, opts)).join('')
          : `<div class="sp-board-col-empty">Drop items here</div>`}
              </div>
            </div>
          `;
    }).join('')}
      </div>
    `;
  },

  renderBoardMiniCard(task, sprintId, opts = {}) {
    const esc = Utils.escapeHTML;
    const isDone = task.status === 'done';
    const isBlocked = task.status === 'blocked';
    const project = AppState.projects.find(p => p.id === task.projectId);
    const pColor = (project && project.color) || 'var(--accent-primary)';
    const priorityIcon = this._getPriorityIcon(task.priority);
    const typeIcon = this._getTypeIcon(task.type);

    const subtasks = AppState.tasks.filter(item => item.parentId === task.id);
    const completedSubtasks = subtasks.filter(item => item.status === 'done').length;

    let dueChip = '';
    if (task.dueDate) {
      const due = new Date(task.dueDate);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const overdue = !isDone && task.status !== 'cancelled' && due < today;
      dueChip = `<span class="sp-mini-due ${overdue ? 'is-overdue' : ''}"><i class="fa-regular fa-calendar"></i> ${Utils.formatDate(task.dueDate)}</span>`;
    }

    return `
      <div class="sp-board-card backlog-item-row ${isDone ? 'is-done' : ''} ${isBlocked ? 'is-blocked' : ''}"
           style="--card-proj-color: ${pColor};"
           draggable="true" data-task-id="${esc(task.id)}" data-current-sprint="${esc(sprintId)}">
        <div class="sp-board-card-top">
          <div class="sp-board-card-id">
            <button type="button" class="sp-row-check ${isDone ? 'is-checked' : ''}" data-sprint-action="toggle-done" aria-pressed="${isDone}" title="${isDone ? 'Reopen item' : 'Mark done'}">
              ${isDone ? '<i class="fa-solid fa-check"></i>' : ''}
            </button>
            <span class="type-icon type-${esc(task.type || 'task')}"><i class="fa-solid ${typeIcon}"></i></span>
            <span class="sp-mono-key" data-sprint-action="open">${esc(task.key)}</span>
          </div>
          <div class="sp-board-card-right">
            <span class="planner-prio prio-${esc(task.priority)}" title="${esc(task.priority)} priority"><i class="${priorityIcon}"></i></span>
            <button type="button" class="sp-card-unassign btn-remove-from-sprint" data-task-id="${esc(task.id)}" title="Move back to backlog">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        <div class="sp-board-card-title" data-sprint-action="open">${esc(task.title)}</div>

        <div class="sp-board-card-foot">
          <div class="sp-board-card-badges">
            ${opts.showProjectChip && project ? `<span class="sp-dot" style="background:${pColor};" title="${esc(project.name)}"></span>` : ''}
            ${isBlocked ? `<span class="sp-pill tone-danger">Blocked</span>` : ''}
            ${task.storyPoints > 0 ? `<span class="sp-pts-badge">${task.storyPoints}p</span>` : ''}
            ${subtasks.length ? `<span class="sp-chip"><i class="fa-solid fa-network-wired"></i> ${completedSubtasks}/${subtasks.length}</span>` : ''}
            ${dueChip}
          </div>
          ${StatusControl.pillHTML(task)}
        </div>
      </div>
    `;
  },

  renderActiveWorkItemRow(task, sprintId, opts = {}) {
    const esc = Utils.escapeHTML;
    const isDone = task.status === 'done';
    const project = AppState.projects.find(p => p.id === task.projectId);
    const pColor = (project && project.color) || 'var(--accent-primary)';
    const subtasks = AppState.tasks.filter(item => item.parentId === task.id);
    const completedSubtasks = subtasks.filter(item => item.status === 'done').length;
    const typeIcon = this._getTypeIcon(task.type);
    const priorityIcon = this._getPriorityIcon(task.priority);

    let dueTag = '';
    if (task.dueDate) {
      const due = new Date(task.dueDate);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const overdue = !isDone && task.status !== 'cancelled' && due < today;
      dueTag = `<span class="sp-due-tag ${overdue ? 'is-overdue' : ''}"><i class="fa-regular fa-calendar"></i> ${Utils.formatDate(task.dueDate)}</span>`;
    }

    return `
      <div class="sp-workitem-row backlog-item-row ${isDone ? 'is-done' : ''}"
           style="--row-proj-color: ${pColor};"
           draggable="true" data-task-id="${esc(task.id)}" data-current-sprint="${esc(sprintId)}">
        <span class="sp-row-drag" title="Drag to change status or move sprint"><i class="fa-solid fa-grip-vertical"></i></span>
        <button type="button" class="sp-row-check ${isDone ? 'is-checked' : ''}" data-sprint-action="toggle-done" aria-pressed="${isDone}" aria-label="${isDone ? 'Mark as incomplete' : 'Mark as done'}">
          ${isDone ? '<i class="fa-solid fa-check"></i>' : ''}
        </button>
        <span class="planner-prio prio-${esc(task.priority)}" title="${esc(task.priority)} priority"><i class="${priorityIcon}"></i></span>
        <span class="type-icon type-${esc(task.type || 'task')}"><i class="fa-solid ${typeIcon}"></i></span>
        <span class="sp-mono-key" data-sprint-action="open">${esc(task.key)}</span>
        <span class="sp-row-title" data-sprint-action="open">${esc(task.title)}</span>

        <div class="sp-row-meta">
          ${opts.showProjectChip && project ? `<span class="sp-chip"><span class="sp-dot" style="background:${pColor}"></span>${esc(project.key || project.name)}</span>` : ''}
          ${subtasks.length ? `<span class="sp-chip" title="Subtasks"><i class="fa-solid fa-network-wired"></i> ${completedSubtasks}/${subtasks.length}</span>` : ''}
          ${dueTag}
          ${task.storyPoints > 0 ? `<span class="sp-pts-badge">${task.storyPoints} pts</span>` : ''}
          ${StatusControl.pillHTML(task)}
          <button type="button" class="sp-row-remove btn-remove-from-sprint" data-task-id="${esc(task.id)}" title="Move back to backlog">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>
    `;
  },

  // ── UPCOMING SPRINT CARD (SCENARIO-AWARE ACTIONS, EXCEPTION-ONLY BADGES) ──
  renderCompressedUpcomingSprint(sprint, sprintTasks, index = 0, opts = {}) {
    const esc = Utils.escapeHTML;
    const hasActiveSprint = Boolean(opts.hasActiveSprint);
    const sortedTasks = [...sprintTasks].sort((a, b) => this._sortByItemId(a, b));
    const total = sortedTasks.length;
    const totalPoints = sortedTasks.reduce((sum, t) => sum + (Number(t.storyPoints) || 0), 0);
    const sprintProject = (!AppState.selectedProjectId && sprint.projectId)
      ? AppState.projects.find(p => p.id === sprint.projectId)
      : null;
    const accentColor = (sprintProject && sprintProject.color) || 'var(--sp-brand)';
    const isAutoGlobal = !(AppState.settings && AppState.settings.autoSprintSchedule === false);
    const isManualOverride = isAutoGlobal && sprint.autoSchedule === false;

    let cycleDays = '';
    if (sprint.startDate && sprint.endDate) {
      const d = Math.max(1, Math.round((new Date(sprint.endDate) - new Date(sprint.startDate)) / 86400000));
      if (!isNaN(d)) cycleDays = `${d}d`;
    }

    const previewKeys = sortedTasks.slice(0, 4);
    const remainingKeys = Math.max(0, sortedTasks.length - previewKeys.length);

    return `
      <article class="sp-upcoming-card sprint-drop-zone ${index === 0 && hasActiveSprint ? 'is-next-up' : ''}"
               style="--card-accent: ${accentColor};"
               data-sprint-id="${esc(sprint.id)}"
               data-open-sprint-popup="${esc(sprint.id)}"
               title="Click to open ${esc(sprint.name)} workspace">
        <div class="sp-up-main">
          <div class="sp-up-head">
            <div class="sp-up-title-group">
              ${index === 0 && hasActiveSprint ? `<span class="sp-pill tone-brand">Next</span>` : `<span class="sp-seq-tag">#${hasActiveSprint ? index + 1 : index + 2}</span>`}
              <h4>${esc(sprint.name)}</h4>
              ${sprintProject ? `
                <span class="sp-chip">
                  <span class="sp-dot" style="background:${sprintProject.color || 'var(--accent-primary)'};"></span>
                  ${esc(sprintProject.key || sprintProject.name)}
                </span>
              ` : ''}
              ${isManualOverride ? `<span class="sp-pill tone-neutral" title="Auto-Pilot disabled for this sprint">Manual</span>` : ''}
            </div>
            ${sprint.startDate && sprint.endDate ? `
              <span class="sp-up-window">
                ${Utils.formatDate(sprint.startDate)} – ${Utils.formatDate(sprint.endDate)}${cycleDays ? ` · ${cycleDays}` : ''}
              </span>
            ` : ''}
          </div>

          ${sprint.goal ? `<p class="sp-up-goal">${esc(sprint.goal)}</p>` : ''}

          <div class="sp-up-footer">
            <div class="sp-up-stats">
              <span class="sp-metric-chip"><strong>${total}</strong> item${total === 1 ? '' : 's'}</span>
              ${totalPoints > 0 ? `<span class="sp-metric-chip is-pts"><strong>${totalPoints}</strong> pts</span>` : ''}
              ${previewKeys.length > 0 ? `
                <div class="sp-key-preview-row">
                  ${previewKeys.map(t => `<span class="sp-key-chip ${t.status === 'done' ? 'is-done' : ''}">${esc(t.key)}</span>`).join('')}
                  ${remainingKeys > 0 ? `<span class="sp-key-more">+${remainingKeys}</span>` : ''}
                </div>
              ` : `<span class="sp-muted-hint">Drop backlog items here</span>`}
            </div>

            <div class="sp-up-actions">
              <button type="button" class="btn btn-secondary btn-sm btn-add-existing" data-sprint-id="${esc(sprint.id)}" title="Commit backlog items">
                <i class="fa-solid fa-plus"></i> Scope
              </button>
              <button type="button" class="sp-icon-btn sp-reveal-action" onclick="event.stopPropagation(); BacklogView.openEditSprintModal('${esc(sprint.id)}')" title="Edit sprint">
                <i class="fa-solid fa-pen"></i>
              </button>
              <button type="button" class="sp-icon-btn sp-reveal-action" data-open-sprint-popup-btn="${esc(sprint.id)}" title="Open cycle workspace">
                <i class="fa-solid fa-up-right-from-square"></i>
              </button>
              ${!hasActiveSprint ? `
                <button type="button" class="btn btn-secondary btn-sm" onclick="event.stopPropagation(); BacklogView.startSprint('${esc(sprint.id)}')">
                  <i class="fa-solid fa-play"></i> Start
                </button>
              ` : ''}
            </div>
          </div>
        </div>
      </article>
    `;
  },

  // ── COMPLETED SPRINT CARD ──
  renderCompressedCompletedSprint(sprint, sprintTasks) {
    const esc = Utils.escapeHTML;
    const stats = this._analyzeCompletedSprint(sprint, sprintTasks);
    const sprintProject = (!AppState.selectedProjectId && sprint.projectId)
      ? AppState.projects.find(p => p.id === sprint.projectId)
      : null;

    const ringC = 2 * Math.PI * 18;
    const ringOffset = ringC * (1 - stats.completionPct / 100);
    const ringColor = stats.completionPct >= 80
      ? 'var(--sp-success-dot)'
      : stats.completionPct >= 50
        ? 'var(--sp-warning-dot)'
        : 'var(--sp-brand)';

    return `
      <article class="sp-history-card"
               data-sprint-id="${esc(sprint.id)}"
               data-open-completed-popup="${esc(sprint.id)}"
               title="Open ${esc(sprint.name)} retrospective report">
        <div class="sp-history-top">
          <div class="sp-medallion">
            <svg viewBox="0 0 44 44" aria-hidden="true">
              <circle class="sp-medallion-track" cx="22" cy="22" r="18"></circle>
              <circle class="sp-medallion-fill" cx="22" cy="22" r="18"
                style="stroke: ${ringColor}; stroke-dasharray: ${ringC.toFixed(2)}; stroke-dashoffset: ${ringOffset.toFixed(2)};"></circle>
            </svg>
            <span>${stats.completionPct}%</span>
          </div>

          <div class="sp-history-info">
            <div class="sp-history-title-row">
              <h4>${esc(sprint.name)}</h4>
              ${sprintProject ? `
                <span class="sp-chip">
                  <span class="sp-dot" style="background:${sprintProject.color || 'var(--accent-primary)'};"></span>
                  ${esc(sprintProject.key || sprintProject.name)}
                </span>
              ` : ''}
            </div>
            <span class="sp-history-meta">Closed ${esc(stats.completedAtLabel)} · ${stats.durationDays}d cycle</span>
            ${sprint.goal ? `<p class="sp-history-goal">${esc(sprint.goal)}</p>` : ''}
          </div>
        </div>

        <div class="sp-history-bottom">
          <div class="sp-history-metrics">
            <span class="sp-metric-chip is-done"><strong>${stats.completedCount}/${stats.committedCount}</strong> delivered</span>
            ${stats.committedPoints > 0 ? `<span class="sp-metric-chip is-pts"><strong>${stats.completedPoints}/${stats.committedPoints}</strong> pts</span>` : ''}
            ${stats.totalTracked > 0 ? `<span class="sp-metric-chip"><i class="fa-regular fa-clock"></i> ${Utils.formatMinutes(stats.totalTracked)}</span>` : ''}
            ${stats.bufferCompletedCount > 0 ? `<span class="sp-pill tone-warning" title="Completed within the 2-day buffer period"><i class="fa-solid fa-triangle-exclamation"></i> ${stats.bufferCompletedCount} in buffer</span>` : ''}
            ${stats.incompleteCount > 0 ? `<span class="sp-pill tone-warning">${stats.incompleteCount} rolled over</span>` : ''}
          </div>

          <div class="sp-history-actions">
            <button type="button" class="sp-icon-btn sp-reveal-action" onclick="event.stopPropagation(); AppState.reopenSprint('${esc(sprint.id)}')" title="Reopen sprint">
              <i class="fa-solid fa-rotate-left"></i>
            </button>
            <button type="button" class="sp-icon-btn sp-reveal-action" onclick="event.stopPropagation(); BacklogView.openEditSprintModal('${esc(sprint.id)}')" title="Edit sprint">
              <i class="fa-solid fa-pen"></i>
            </button>
            <button type="button" class="sp-icon-btn sp-reveal-action is-danger" onclick="event.stopPropagation(); AppState.deleteSprint('${esc(sprint.id)}')" title="Delete sprint">
              <i class="fa-regular fa-trash-can"></i>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-open-completed-popup-btn="${esc(sprint.id)}">
              <i class="fa-solid fa-chart-pie"></i> Report
            </button>
          </div>
        </div>
      </article>
    `;
  },

  // ── POPUP MODAL FOR UPCOMING / ACTIVE SPRINT DETAILS (CYCLE WORKSPACE) ──
  openSprintDetailModal(sprintId, options = {}) {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    if (sprint.status === 'completed') {
      this.openSprintReportModal(sprintId);
      return;
    }

    let isScheduleOpen = Boolean(options.openSchedule);
    let popupSearchQuery = '';

    const renderModalContent = (focusSelector = null) => {
      const freshSprint = AppState.sprints.find(s => s.id === sprintId);
      if (!freshSprint) {
        Modal.close();
        return;
      }

      const esc = Utils.escapeHTML;
      const isActive = freshSprint.status === 'active';
      const sprintTasks = AppState.tasks
        .filter(t => t.sprintId === freshSprint.id)
        .sort((a, b) => this._sortByItemId(a, b));

      const unassignedCount = (AppState.tasks || []).filter(
        t => !t.sprintId && t.status !== 'done' && t.status !== 'cancelled' && (!freshSprint.projectId || t.projectId === freshSprint.projectId)
      ).length;

      const total = sprintTasks.length;
      const doneCount = sprintTasks.filter(t => t.status === 'done').length;
      const activeCount = sprintTasks.filter(t => t.status === 'inprogress' || t.status === 'inreview').length;
      const todoCount = sprintTasks.filter(t => t.status === 'todo' || t.status === 'backlog').length;
      const blockedCount = sprintTasks.filter(t => t.status === 'blocked').length;
      const progress = total ? Math.round((doneCount / total) * 100) : 0;

      const totalPoints = sprintTasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
      const donePoints = sprintTasks.filter(t => t.status === 'done').reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
      const totalEst = sprintTasks.reduce((s, t) => s + (Number(t.estimate) || 0), 0);
      const totalTracked = sprintTasks.reduce((s, t) => s + (Number(t.trackedTime) || 0), 0);

      const sprintProject = freshSprint.projectId ? AppState.projects.find(p => p.id === freshSprint.projectId) : null;
      const { startMs, endMs } = AppState.getSprintWindowMs(freshSprint);
      const startDateLabel = Utils.formatDate(startMs);
      const startTimeHMS = Utils.formatTimeHMS(startMs);
      const endDateLabel = Utils.formatDate(endMs);
      const endTimeHMS = Utils.formatTimeHMS(endMs);

      let cycleDays = 14;
      let timeElapsedPct = null;
      let timingLabel = `${cycleDays}d cycle`;
      let timingTone = 'tone-brand';
      const nowMs = Date.now();
      if (startMs && endMs) {
        const span = Math.max(86400000, endMs - startMs);
        cycleDays = Math.max(1, Math.round(span / 86400000));
        if (isActive) {
          timeElapsedPct = Math.min(100, Math.max(0, Math.round(((nowMs - startMs) / span) * 100)));
          const diff = Math.ceil((endMs - nowMs) / 86400000);
          timingTone = diff < 0 ? 'tone-danger' : diff <= 3 ? 'tone-warning' : 'tone-brand';
          timingLabel = diff > 0 ? `${diff}d left` : diff === 0 ? 'Ends today' : `${Math.abs(diff)}d overdue`;
        } else {
          const daysUntil = Math.ceil((startMs - nowMs) / 86400000);
          timingLabel = daysUntil > 0 ? `Starts in ${daysUntil}d` : daysUntil === 0 ? 'Starts today' : `${cycleDays}d planned`;
        }
      }

      const filteredPopupTasks = !popupSearchQuery.trim()
        ? sprintTasks
        : sprintTasks.filter(t => {
          const q = popupSearchQuery.trim().toLowerCase();
          return (t.key && t.key.toLowerCase().includes(q)) || (t.title && t.title.toLowerCase().includes(q));
        });

      const projGroups = this._groupTasksByProject(filteredPopupTasks);
      const showProjectGroups = projGroups.length > 1;
      const defaultProjectId = freshSprint.projectId || AppState.selectedProjectId || (AppState.projects[0] && AppState.projects[0].id) || '';
      const showQuickProjectSelect = !freshSprint.projectId && (AppState.projects || []).length > 1;

      const kpiCards = [];
      if (total > 0) {
        kpiCards.push({
          label: 'Completion',
          value: `${progress}%`,
          sub: `${doneCount} of ${total} done`
        });
        const breakdownParts = [`${todoCount} to do`, `${activeCount} active`];
        if (blockedCount > 0) breakdownParts.push(`${blockedCount} blocked`);
        kpiCards.push({
          label: 'Work Mix',
          value: `${todoCount + activeCount + blockedCount} <small>open</small>`,
          sub: breakdownParts.join(' · ')
        });
        if (totalPoints > 0) {
          kpiCards.push({
            label: 'Story Points',
            value: `${donePoints}<small>/${totalPoints} pts</small>`,
            sub: `${Math.max(0, totalPoints - donePoints)} pts remaining`
          });
        }
        if (totalTracked > 0 || totalEst > 0) {
          kpiCards.push({
            label: 'Time Logged',
            value: `${Utils.formatMinutes(totalTracked)}`,
            sub: totalEst ? `of ${Utils.formatMinutes(totalEst)} estimated` : 'Logged across tasks'
          });
        } else {
          kpiCards.push({
            label: isActive ? 'Elapsed' : 'Duration',
            value: isActive && timeElapsedPct !== null ? `${timeElapsedPct}%` : `${cycleDays}d`,
            sub: timingLabel
          });
        }
      }

      const hasAnotherActiveSprint = !isActive && AppState.sprints.some(s => s.status === 'active' && s.id !== freshSprint.id);

      const bodyHTML = `
        <div class="sp-detail-popup" data-sp-popup-root="1">
          <!-- TOP CONTEXT & SCHEDULE SUMMARY -->
          <div class="sp-popup-summary-bar">
            <div class="sp-popup-summary-left">
              <div class="sp-popup-meta-row">
                <span class="${isActive ? 'sp-live-pill' : 'sp-pill tone-brand'}">
                  ${isActive ? '<span class="sp-live-dot"></span> Active Sprint' : 'Planned Sprint'}
                </span>
                <span class="sp-pill ${timingTone}">${esc(timingLabel)}</span>
                ${sprintProject ? `
                  <span class="sp-chip">
                    <span class="sp-dot" style="background:${sprintProject.color || 'var(--accent-primary)'};"></span>
                    ${esc(sprintProject.name)}
                  </span>
                ` : ''}
                ${freshSprint.autoSchedule === false && !(AppState.settings && AppState.settings.autoSprintSchedule === false)
          ? `<span class="sp-pill tone-neutral">Manual Schedule</span>`
          : ''}
              </div>

              <div class="sp-popup-schedule-row">
                <span class="sp-popup-dates">
                  <i class="fa-regular fa-calendar"></i>
                  <span class="sp-popup-dt-pair">
                    <strong>${esc(startDateLabel)}</strong>
                    <code class="sp-hms-badge" title="Start time (24h HH:MM:SS)">${esc(startTimeHMS)}</code>
                  </span>
                  <span class="sp-popup-dt-sep">→</span>
                  <span class="sp-popup-dt-pair">
                    <strong>${esc(endDateLabel)}</strong>
                    <code class="sp-hms-badge" title="End time (24h HH:MM:SS)">${esc(endTimeHMS)}</code>
                  </span>
                  <span class="sp-popup-dt-days">(${cycleDays}d)</span>
                </span>
                <button type="button" class="sp-schedule-toggle-btn ${isScheduleOpen ? 'is-open' : ''}" id="popup-btn-toggle-schedule">
                  <i class="fa-regular fa-clock"></i>
                  <span>${isScheduleOpen ? 'Hide Editor' : 'Adjust Window'}</span>
                </button>
              </div>

              ${freshSprint.goal ? `<p class="sp-popup-goal">${esc(freshSprint.goal)}</p>` : ''}
            </div>

            <div class="sp-popup-summary-actions">
              ${unassignedCount > 0 ? `
                <button type="button" class="btn btn-secondary btn-sm" id="popup-btn-add-existing">
                  <i class="fa-solid fa-arrow-down-short-wide"></i> Pull Backlog (${unassignedCount})
                </button>
              ` : ''}
              <button type="button" class="btn btn-secondary btn-sm" id="popup-btn-edit-sprint" title="Edit sprint details">
                <i class="fa-solid fa-pen"></i> Settings
              </button>
              <button type="button" class="btn btn-primary btn-sm" id="popup-btn-new-issue" title="Open full task editor">
                <i class="fa-solid fa-plus"></i> Full Task
              </button>
            </div>
          </div>

          <!-- COLLAPSIBLE PRECISION HH:MM:SS WINDOW EDITOR -->
          <div class="sp-popup-datetime-bar ${isScheduleOpen ? '' : 'sp-is-hidden'}" data-sp-schedule-drawer="1" aria-label="Edit sprint schedule">
            <div class="sp-popup-dt-group">
              <label class="sp-popup-dt-field-label" for="popup-sprint-start-date">
                <i class="fa-regular fa-calendar-check"></i> Start (Date &amp; HH:MM:SS)
              </label>
              <div class="sp-popup-dt-inputs">
                <input type="date" id="popup-sprint-start-date" class="form-input sp-popup-date-input" value="${esc(Utils.toDateInputValue(startMs))}" aria-label="Sprint start date">
                <input type="time" id="popup-sprint-start-time" class="form-input sp-popup-time-input" step="1" value="${esc(startTimeHMS)}" aria-label="Sprint start time HH:MM:SS">
                <span class="sp-hms-readout" id="popup-start-hms-readout">${esc(startTimeHMS)}</span>
              </div>
            </div>

            <span class="sp-popup-dt-bar-arrow"><i class="fa-solid fa-arrow-right-long"></i></span>

            <div class="sp-popup-dt-group">
              <label class="sp-popup-dt-field-label" for="popup-sprint-end-date">
                <i class="fa-solid fa-flag-checkered"></i> End (Date &amp; HH:MM:SS)
              </label>
              <div class="sp-popup-dt-inputs">
                <input type="date" id="popup-sprint-end-date" class="form-input sp-popup-date-input" value="${esc(Utils.toDateInputValue(endMs))}" aria-label="Sprint end date">
                <input type="time" id="popup-sprint-end-time" class="form-input sp-popup-time-input" step="1" value="${esc(endTimeHMS)}" aria-label="Sprint end time HH:MM:SS">
                <span class="sp-hms-readout" id="popup-end-hms-readout">${esc(endTimeHMS)}</span>
              </div>
            </div>

            <button type="button" class="btn btn-primary btn-sm sp-popup-dt-save-btn" id="popup-btn-save-datetime">
              <i class="fa-solid fa-check"></i> Apply Window
            </button>
          </div>

          <!-- SCENARIO-ADAPTIVE KPI BAR + SEGMENTED VELOCITY RAIL -->
          ${total > 0 ? `
            <div class="sc-kpi-wrap">
              <div class="sc-kpi-grid" style="--kpi-cols:${kpiCards.length};">
                ${kpiCards.map(c => `
                  <div class="sc-kpi-card">
                    <span class="sc-kpi-label">${c.label}</span>
                    <strong class="sc-kpi-value">${c.value}</strong>
                    <span class="sc-kpi-sub">${esc(c.sub)}</span>
                  </div>
                `).join('')}
              </div>
              ${this._renderSegmentedBarHTML(sprintTasks, isActive ? timeElapsedPct : null)}
            </div>
          ` : ''}

          <!-- INLINE QUICK-ADD INSIDE WORKSPACE POPUP -->
          <form id="popup-quick-add-form" class="sp-composer">
            <span class="sp-composer-icon"><i class="fa-solid fa-plus"></i></span>
            <input type="text" id="popup-quick-title" placeholder="Quick-add task to ${esc(freshSprint.name)}... (Enter)" maxlength="180" autocomplete="off">
            <div class="sp-composer-controls">
              ${showQuickProjectSelect ? `
                <select id="popup-quick-project" aria-label="Project">
                  ${AppState.projects.map(p => `<option value="${esc(p.id)}" ${p.id === defaultProjectId ? 'selected' : ''}>${esc(p.key || p.name)}</option>`).join('')}
                </select>
              ` : ''}
              <select id="popup-quick-priority" aria-label="Priority">
                <option value="high">High</option>
                <option value="medium" selected>Medium</option>
                <option value="low">Low</option>
                <option value="critical">Critical</option>
              </select>
              <select id="popup-quick-points" aria-label="Story points">
                <option value="0">0 pts</option>
                <option value="1">1 pt</option>
                <option value="2">2 pts</option>
                <option value="3" selected>3 pts</option>
                <option value="5">5 pts</option>
                <option value="8">8 pts</option>
              </select>
              <button type="submit" class="btn btn-primary btn-sm">Add</button>
            </div>
          </form>

          <!-- COMMITTED WORK ITEMS -->
          <div class="sc-tasks-section">
            <div class="sc-tasks-section-head">
              <h4>Scoped Work Items <span class="sp-count-pill">${total}</span></h4>
              ${total >= 5 ? `
                <div class="sp-popup-search">
                  <i class="fa-solid fa-magnifying-glass"></i>
                  <input type="text" id="popup-task-search" value="${esc(popupSearchQuery)}" placeholder="Filter items..." aria-label="Filter tasks in sprint">
                </div>
              ` : ''}
            </div>

            ${total === 0 ? `
              <div class="sc-empty-box">
                <strong>No work items in ${esc(freshSprint.name)} yet</strong>
                <p>Capture a task above or pull existing items from your product backlog.</p>
                ${unassignedCount > 0 ? `
                  <button type="button" class="btn btn-secondary btn-sm" id="popup-empty-pull-btn">
                    <i class="fa-solid fa-arrow-down-short-wide"></i> Pull from Backlog (${unassignedCount})
                  </button>
                ` : ''}
              </div>
            ` : filteredPopupTasks.length === 0 ? `
              <div class="sc-empty-box">
                <strong>No tasks match "${esc(popupSearchQuery)}"</strong>
              </div>
            ` : showProjectGroups ? `
              <div class="sc-project-groups">
                ${projGroups.map(group => {
            const p = group.project;
            const pColor = p.color || 'var(--accent-primary)';
            const grpPoints = group.tasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
            const grpDone = group.tasks.filter(t => t.status === 'done').length;
            return `
                    <div class="sc-project-group">
                      <div class="sc-project-group-header">
                        <div class="sc-project-group-left">
                          <span class="sc-dot" style="background: ${pColor};"></span>
                          <strong>${esc(p.name)}</strong>
                          ${p.key ? `<span class="sc-proj-key">${esc(p.key)}</span>` : ''}
                        </div>
                        <span class="sc-proj-meta">${grpDone}/${group.tasks.length} done${grpPoints > 0 ? ` · ${grpPoints} pts` : ''}</span>
                      </div>
                      <div class="sc-task-list">
                        ${group.tasks.map(t => this._renderPopupInteractiveTaskRow(t)).join('')}
                      </div>
                    </div>
                  `;
          }).join('')}
              </div>
            ` : `
              <div class="sc-project-group">
                <div class="sc-task-list">
                  ${filteredPopupTasks.map(t => this._renderPopupInteractiveTaskRow(t)).join('')}
                </div>
              </div>
            `}
          </div>
        </div>
      `;

      const footerButtons = [
        {
          text: '<i class="fa-regular fa-trash-can"></i> Delete Sprint',
          class: 'btn-ghost sp-footer-danger-left',
          onClick: () => {
            Modal.confirm(
              `Delete ${freshSprint.name}?`,
              'This removes the sprint and moves any open tasks back to the backlog.',
              () => {
                AppState.deleteSprint(freshSprint.id, true, false);
              }
            );
          }
        },
        {
          text: 'Close',
          class: 'btn-secondary',
          onClick: () => Modal.close()
        }
      ];

      if (isActive) {
        footerButtons.push({
          text: '<i class="fa-solid fa-flag-checkered"></i> Complete Sprint',
          class: 'btn-primary',
          onClick: () => {
            Modal.close();
            this.completeSprint(freshSprint.id);
          }
        });
      } else if (!hasAnotherActiveSprint) {
        footerButtons.push({
          text: '<i class="fa-solid fa-play"></i> Start Sprint',
          class: 'btn-primary',
          onClick: () => {
            const started = AppState.startSprint(freshSprint.id);
            if (started) Modal.close();
          }
        });
      }

      Modal.open({
        title: `<i class="fa-regular fa-calendar-check"></i> ${esc(freshSprint.name)}`,
        body: bodyHTML,
        size: 'xl',
        footerButtons
      });

      setTimeout(() => {
        const modalRoot = document.querySelector('.sp-detail-popup');
        if (!modalRoot) return;

        if (focusSelector) {
          const elToFocus = modalRoot.querySelector(focusSelector);
          if (elToFocus) {
            elToFocus.focus();
            if (typeof elToFocus.setSelectionRange === 'function' && elToFocus.value) {
              const len = elToFocus.value.length;
              try { elToFocus.setSelectionRange(len, len); } catch (_) { }
            }
          }
        }

        const toggleScheduleBtn = modalRoot.querySelector('#popup-btn-toggle-schedule');
        const scheduleDrawer = modalRoot.querySelector('[data-sp-schedule-drawer]');
        if (toggleScheduleBtn && scheduleDrawer) {
          toggleScheduleBtn.addEventListener('click', () => {
            isScheduleOpen = !isScheduleOpen;
            scheduleDrawer.classList.toggle('sp-is-hidden', !isScheduleOpen);
            toggleScheduleBtn.classList.toggle('is-open', isScheduleOpen);
            const lbl = toggleScheduleBtn.querySelector('span');
            if (lbl) lbl.textContent = isScheduleOpen ? 'Hide Editor' : 'Adjust Window';
          });
        }

        const openAddExisting = () => {
          Modal.close();
          this.openAddExistingTasksModal(freshSprint.id);
        };
        const addExistingBtn = modalRoot.querySelector('#popup-btn-add-existing');
        if (addExistingBtn) addExistingBtn.addEventListener('click', openAddExisting);
        const emptyPullBtn = modalRoot.querySelector('#popup-empty-pull-btn');
        if (emptyPullBtn) emptyPullBtn.addEventListener('click', openAddExisting);

        const newIssueBtn = modalRoot.querySelector('#popup-btn-new-issue');
        if (newIssueBtn) {
          newIssueBtn.addEventListener('click', () => {
            Modal.close();
            TaskModal.openCreate({ sprintId: freshSprint.id, projectId: freshSprint.projectId || '' });
          });
        }

        const editSprintBtn = modalRoot.querySelector('#popup-btn-edit-sprint');
        if (editSprintBtn) {
          editSprintBtn.addEventListener('click', () => {
            Modal.close();
            this.openEditSprintModal(freshSprint.id);
          });
        }

        const quickAddForm = modalRoot.querySelector('#popup-quick-add-form');
        if (quickAddForm) {
          quickAddForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const titleEl = quickAddForm.querySelector('#popup-quick-title');
            const projEl = quickAddForm.querySelector('#popup-quick-project');
            const prioEl = quickAddForm.querySelector('#popup-quick-priority');
            const ptsEl = quickAddForm.querySelector('#popup-quick-points');
            const title = titleEl ? titleEl.value.trim() : '';
            if (!title) return;

            const projectId = (projEl && projEl.value)
              || freshSprint.projectId
              || AppState.selectedProjectId
              || (AppState.projects[0] && AppState.projects[0].id)
              || 'proj_web';

            AppState.createTask({
              title,
              projectId,
              sprintId: freshSprint.id,
              priority: (prioEl && prioEl.value) || 'medium',
              storyPoints: ptsEl ? Number(ptsEl.value) || 0 : 0,
              status: 'todo',
              type: 'task'
            });
            Toast.success(`Added item to ${freshSprint.name}`);
            renderModalContent('#popup-quick-title');
          });
        }

        const popupSearchInput = modalRoot.querySelector('#popup-task-search');
        if (popupSearchInput) {
          popupSearchInput.addEventListener('input', (e) => {
            popupSearchQuery = e.target.value || '';
            renderModalContent('#popup-task-search');
          });
        }

        const startDateInput = modalRoot.querySelector('#popup-sprint-start-date');
        const startTimeInput = modalRoot.querySelector('#popup-sprint-start-time');
        const endDateInput = modalRoot.querySelector('#popup-sprint-end-date');
        const endTimeInput = modalRoot.querySelector('#popup-sprint-end-time');
        const startReadout = modalRoot.querySelector('#popup-start-hms-readout');
        const endReadout = modalRoot.querySelector('#popup-end-hms-readout');
        const saveDateTimeBtn = modalRoot.querySelector('#popup-btn-save-datetime');

        if (startTimeInput && startReadout) {
          startTimeInput.addEventListener('input', () => {
            startReadout.textContent = Utils.parseTimeHMS(startTimeInput.value, '00:00:00').formatted;
          });
        }
        if (endTimeInput && endReadout) {
          endTimeInput.addEventListener('input', () => {
            endReadout.textContent = Utils.parseTimeHMS(endTimeInput.value, '23:59:59').formatted;
          });
        }

        if (saveDateTimeBtn) {
          saveDateTimeBtn.addEventListener('click', () => {
            const sDateVal = startDateInput ? startDateInput.value : '';
            const sTimeVal = startTimeInput ? startTimeInput.value : '00:00:00';
            const eDateVal = endDateInput ? endDateInput.value : '';
            const eTimeVal = endTimeInput ? endTimeInput.value : '23:59:59';

            const newStartIso = Utils.combineDateAndTimeISO(sDateVal, sTimeVal, '00:00:00');
            const newEndIso = Utils.combineDateAndTimeISO(eDateVal, eTimeVal, '23:59:59');

            if (!newStartIso || !newEndIso) {
              Toast.warning('Please enter valid start and end dates and HH:MM:SS times.');
              return;
            }
            if (new Date(newEndIso).getTime() <= new Date(newStartIso).getTime()) {
              Toast.warning('End date and time (HH:MM:SS) must be after start date and time.');
              return;
            }

            AppState.updateSprint(freshSprint.id, {
              startDate: newStartIso,
              endDate: newEndIso,
              hasCustomTime: true
            });
            isScheduleOpen = false;
            Toast.success(`Updated window to ${Utils.formatDate(newStartIso)} ${Utils.formatTimeHMS(newStartIso)} → ${Utils.formatDate(newEndIso)} ${Utils.formatTimeHMS(newEndIso)}`);
            renderModalContent();
          });
        }

        modalRoot.querySelectorAll('[data-popup-toggle-done]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tId = btn.dataset.popupToggleDone;
            const task = AppState.tasks.find(t => t.id === tId);
            if (!task) return;
            AppState.updateTask(tId, { status: task.status === 'done' ? 'todo' : 'done' });
            renderModalContent();
          });
        });

        modalRoot.querySelectorAll('[data-popup-task-open]').forEach(el => {
          el.addEventListener('click', (e) => {
            if (e.target.closest('button') || e.target.closest('select') || e.target.closest('.tf-dropdown-trigger')) return;
            const tId = el.dataset.popupTaskOpen;
            Modal.close();
            if (tId) TaskModal.openDetail(tId);
          });
        });

        modalRoot.querySelectorAll('[data-popup-status-select]').forEach(sel => {
          sel.addEventListener('change', (e) => {
            e.stopPropagation();
            const tId = sel.dataset.popupStatusSelect;
            const newStatus = sel.value;
            if (tId && newStatus) {
              AppState.updateTask(tId, { status: newStatus });
              renderModalContent();
            }
          });
        });

        modalRoot.querySelectorAll('[data-popup-remove-task]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tId = btn.dataset.popupRemoveTask;
            if (tId) {
              AppState.updateTask(tId, { sprintId: null });
              Toast.info('Moved work item back to backlog');
              renderModalContent();
            }
          });
        });
      }, 30);
    };

    renderModalContent();
  },

  _renderPopupInteractiveTaskRow(task) {
    const esc = Utils.escapeHTML;
    const isDone = task.status === 'done';
    const typeIcon = this._getTypeIcon(task.type);
    const priorityIcon = this._getPriorityIcon(task.priority);

    const subtasks = AppState.tasks.filter(item => item.parentId === task.id);
    const completedSubtasks = subtasks.filter(item => item.status === 'done').length;

    let dueChip = '';
    if (task.dueDate) {
      const due = new Date(task.dueDate);
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const overdue = !isDone && task.status !== 'cancelled' && due < today;
      dueChip = `<span class="sp-due-tag ${overdue ? 'is-overdue' : ''}"><i class="fa-regular fa-calendar"></i> ${Utils.formatDate(task.dueDate)}</span>`;
    }

    const statuses = [
      { id: 'backlog', label: 'Backlog' },
      { id: 'todo', label: 'To Do' },
      { id: 'inprogress', label: 'In Progress' },
      { id: 'inreview', label: 'In Review' },
      { id: 'blocked', label: 'Blocked' },
      { id: 'done', label: 'Done' }
    ];

    return `
      <div class="sc-task-row ${isDone ? 'is-done' : ''}" data-popup-task-open="${esc(task.id)}">
        <button type="button" class="sp-row-check ${isDone ? 'is-checked' : ''}" data-popup-toggle-done="${esc(task.id)}" aria-pressed="${isDone}" title="${isDone ? 'Reopen task' : 'Mark done'}">
          ${isDone ? '<i class="fa-solid fa-check"></i>' : ''}
        </button>
        <span class="planner-prio prio-${esc(task.priority)}" title="${esc(task.priority)} priority"><i class="${priorityIcon}"></i></span>
        <span class="type-icon type-${esc(task.type || 'task')}"><i class="fa-solid ${typeIcon}"></i></span>
        <span class="sc-task-key">${esc(task.key)}</span>
        <span class="sc-task-title">${esc(task.title)}</span>

        <div class="sc-task-meta">
          ${subtasks.length ? `<span class="sp-chip" title="Subtasks"><i class="fa-solid fa-network-wired"></i> ${completedSubtasks}/${subtasks.length}</span>` : ''}
          ${dueChip}
          ${task.storyPoints > 0 ? `<span class="sp-pts-badge">${task.storyPoints} pts</span>` : ''}
          <select class="sp-popup-status-select" data-popup-status-select="${esc(task.id)}" aria-label="Change status for ${esc(task.key)}">
            ${statuses.map(s => `<option value="${s.id}" ${task.status === s.id ? 'selected' : ''}>${s.label}</option>`).join('')}
          </select>
          <button type="button" class="sp-popup-remove-btn" data-popup-remove-task="${esc(task.id)}" title="Move back to backlog">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>
    `;
  },

  // ── COMPLETED SPRINT ANALYTICS ──
  _analyzeCompletedSprint(sprint, currentSprintTasks) {
    const snap = sprint.completionSnapshot || null;
    const taskMap = new Map();

    (currentSprintTasks || []).forEach(t => taskMap.set(t.id, t));

    if (snap && Array.isArray(snap.committedTaskIds)) {
      snap.committedTaskIds.forEach(id => {
        if (!taskMap.has(id)) {
          const found = AppState.tasks.find(t => t.id === id);
          if (found && (!AppState.selectedProjectId || found.projectId === AppState.selectedProjectId)) {
            taskMap.set(id, found);
          }
        }
      });
    }

    // Also include tasks completed during this sprint (including prior-sprint buffer completions)
    (AppState.tasks || []).forEach(t => {
      if (t.completedInSprintId === sprint.id && !taskMap.has(t.id)) {
        if (!AppState.selectedProjectId || t.projectId === AppState.selectedProjectId) {
          taskMap.set(t.id, t);
        }
      }
    });

    const allTasks = [...taskMap.values()].sort((a, b) => this._sortByItemId(a, b));
    const rolledOverIdSet = new Set(snap && Array.isArray(snap.incompleteTaskIds) ? snap.incompleteTaskIds : []);

    // Tasks missed at sprint end, but completed inside THIS sprint's 2-day buffer
    const bufferCompletedIds = new Set();
    allTasks.forEach(t => {
      if (
        rolledOverIdSet.has(t.id) &&
        typeof AppState.getTaskSprintOutcome === 'function' &&
        AppState.getTaskSprintOutcome(t, sprint) === 'late'
      ) {
        bufferCompletedIds.add(t.id);
      }
    });

    // Tasks completed in THIS sprint that originated from a previous sprint's 2-day buffer
    const bufferCarryInMap = new Map();
    const otherCompletedSprints = (AppState.sprints || []).filter(s => s.status === 'completed' && s.id !== sprint.id);
    allTasks.forEach(t => {
      if (rolledOverIdSet.has(t.id) || t.status !== 'done') return;
      if (typeof AppState.wasTaskIncompleteInSprint !== 'function' || typeof AppState.getTaskSprintOutcome !== 'function') return;
      const origin = otherCompletedSprints.find(s =>
        AppState.wasTaskIncompleteInSprint(t, s) && AppState.getTaskSprintOutcome(t, s) === 'late'
      );
      if (origin) bufferCarryInMap.set(t.id, origin);
    });

    const isDelivered = (t) =>
      bufferCompletedIds.has(t.id) ||
      (!rolledOverIdSet.has(t.id) && (t.status === 'done' || (t.sprintId === sprint.id && t.status === 'done')));

    const completedTasks = allTasks.filter(isDelivered);
    const incompleteTasks = allTasks.filter(t => !isDelivered(t) && (rolledOverIdSet.has(t.id) || (t.sprintId === sprint.id && t.status !== 'done')));

    const committedCount = snap && !AppState.selectedProjectId ? Math.max(snap.committedCount || 0, allTasks.length) : allTasks.length;
    const completedCount = completedTasks.length;
    const incompleteCount = incompleteTasks.length;
    const completionPct = committedCount ? Math.round((completedCount / committedCount) * 100) : 0;

    const completedPoints = completedTasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
    const incompletePoints = incompleteTasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
    const committedPoints = completedPoints + incompletePoints;
    const pointsPct = committedPoints ? Math.round((completedPoints / committedPoints) * 100) : (completionPct || 0);

    const totalTracked = allTasks.reduce((s, t) => s + (Number(t.trackedTime) || 0), 0);
    const totalEstimate = allTasks.reduce((s, t) => s + (Number(t.estimate) || 0), 0);

    let durationDays = 14;
    if (sprint.startDate && sprint.endDate) {
      const d = Math.round((new Date(sprint.endDate) - new Date(sprint.startDate)) / 86400000);
      if (!isNaN(d) && d > 0) durationDays = d;
    }

    const completedAtIso = sprint.completedAt || (snap && snap.completedAt) || sprint.endDate;
    const completedAtLabel = completedAtIso ? Utils.formatDate(completedAtIso) : 'Completed';
    const movedToSprint = snap && snap.movedToSprintId ? AppState.sprints.find(s => s.id === snap.movedToSprintId) : null;

    const projGroups = this._groupTasksByProject(allTasks);
    const projectBreakdown = projGroups.map(g => {
      const doneInProj = g.tasks.filter(isDelivered);
      const ptsTotal = g.tasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
      const ptsDone = doneInProj.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
      const tracked = g.tasks.reduce((s, t) => s + (Number(t.trackedTime) || 0), 0);
      return {
        project: g.project,
        total: g.tasks.length,
        done: doneInProj.length,
        pct: g.tasks.length ? Math.round((doneInProj.length / g.tasks.length) * 100) : 0,
        ptsTotal,
        ptsDone,
        tracked
      };
    });

    return {
      allTasks,
      completedTasks,
      incompleteTasks,
      bufferCompletedIds,
      bufferCompletedCount: bufferCompletedIds.size,
      bufferCarryInMap,
      bufferCarryInCount: bufferCarryInMap.size,
      committedCount,
      completedCount,
      incompleteCount,
      completionPct,
      committedPoints,
      completedPoints,
      incompletePoints,
      pointsPct,
      totalTracked,
      totalEstimate,
      durationDays,
      completedAtLabel,
      movedToSprint,
      projectBreakdown
    };
  },

  _renderCompletedSprintTaskRow(task, isRolledOver = false, meta = {}) {
    const esc = Utils.escapeHTML;
    const typeIcon = this._getTypeIcon(task.type);
    const priorityIcon = this._getPriorityIcon(task.priority);

    const subtasks = AppState.tasks.filter(item => item.parentId === task.id);
    const completedSubtasks = subtasks.filter(item => item.status === 'done').length;
    const currentSprint = task.sprintId ? AppState.sprints.find(s => s.id === task.sprintId) : null;

    let bufferBadgeHTML = '';
    if (meta.isBufferDoneInThisSprint) {
      bufferBadgeHTML = `<span class="sp-pill tone-warning" title="Completed within the 2-day buffer period"><i class="fa-solid fa-triangle-exclamation"></i> Done in buffer</span>`;
    } else if (meta.originBufferSprint) {
      bufferBadgeHTML = `<span class="sp-pill tone-warning" title="Completed during ${esc(meta.originBufferSprint.name)}'s 2-day buffer"><i class="fa-solid fa-triangle-exclamation"></i> Buffer · ${esc(meta.originBufferSprint.name)}</span>`;
    } else if (isRolledOver) {
      const inLiveBuffer = meta.sprint && typeof AppState.getTaskSprintOutcome === 'function' && AppState.getTaskSprintOutcome(task, meta.sprint) === 'buffer';
      bufferBadgeHTML = inLiveBuffer
        ? `<span class="sp-pill tone-warning" title="Currently in the 2-day buffer period"><i class="fa-solid fa-triangle-exclamation"></i> In buffer</span>`
        : `<span class="sp-pill tone-warning">${currentSprint ? `In ${esc(currentSprint.name)}` : 'In Backlog'}</span>`;
    }

    return `
      <div class="sc-task-row ${task.status === 'done' ? 'is-done' : ''}" data-completed-task-open="${esc(task.id)}" title="Open ${esc(task.key)}">
        <span class="type-icon type-${esc(task.type || 'task')}"><i class="fa-solid ${typeIcon}"></i></span>
        <span class="sc-task-key">${esc(task.key)}</span>
        <span class="planner-prio prio-${esc(task.priority)}" title="${esc(task.priority)} priority"><i class="${priorityIcon}"></i></span>
        <span class="sc-task-title">${esc(task.title)}</span>

        <div class="sc-task-meta">
          ${subtasks.length ? `<span class="sp-chip"><i class="fa-solid fa-network-wired"></i> ${completedSubtasks}/${subtasks.length}</span>` : ''}
          ${task.trackedTime > 0 || task.estimate > 0 ? `<span class="sp-chip">${Utils.formatMinutes(task.trackedTime || 0)}${task.estimate ? ` / ${Utils.formatMinutes(task.estimate)}` : ''}</span>` : ''}
          ${task.storyPoints > 0 ? `<span class="sp-pts-badge">${task.storyPoints} pts</span>` : ''}
          ${bufferBadgeHTML}
          ${typeof StatusControl !== 'undefined' ? StatusControl.pillHTML(task) : `<span class="sp-pill tone-neutral">${esc(task.status)}</span>`}
        </div>
      </div>
    `;
  },

  // ── SPRINT REPORT HELPERS (shared by popup + PDF) ──
  _sprintReportVerdict(stats) {
    const pct = stats.completionPct;
    if (!stats.committedCount) {
      return { tone: 'neutral', icon: 'fa-circle-info', title: 'No work was planned in this sprint', short: 'No work planned' };
    }
    if (pct >= 90) return { tone: 'success', icon: 'fa-trophy', title: 'Excellent sprint — almost everything got done!', short: 'Excellent' };
    if (pct >= 70) return { tone: 'success', icon: 'fa-thumbs-up', title: 'Solid sprint — most of the work was finished', short: 'On track' };
    if (pct >= 40) return { tone: 'warning', icon: 'fa-scale-balanced', title: 'Partly done — some work carried over', short: 'Partly done' };
    return { tone: 'danger', icon: 'fa-triangle-exclamation', title: 'This sprint fell short of its plan', short: 'Fell short' };
  },

  _humanStatus(status) {
    const map = {
      'todo': 'To do', 'backlog': 'Backlog', 'in-progress': 'In progress', 'in_progress': 'In progress',
      'review': 'In review', 'in-review': 'In review', 'blocked': 'Blocked', 'done': 'Done'
    };
    if (map[status]) return map[status];
    const s = String(status || '').replace(/[-_]+/g, ' ').trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '—';
  },

  _sprintReportData(sprint) {
    const sprintTasks = AppState.tasks.filter(t => t.sprintId === sprint.id);
    const stats = this._analyzeCompletedSprint(sprint, sprintTasks);
    const { startMs, endMs } = AppState.getSprintWindowMs(sprint);
    const verdict = this._sprintReportVerdict(stats);
    const destination = stats.movedToSprint ? stats.movedToSprint.name : 'the backlog';
    return {
      stats,
      verdict,
      destination,
      startLabel: Utils.formatDate(startMs),
      endLabel: Utils.formatDate(endMs),
      startTime: Utils.formatTimeHMS(startMs),
      endTime: Utils.formatTimeHMS(endMs),
      multiProject: stats.projectBreakdown.length > 1
    };
  },

  // ── POPUP MODAL FOR COMPLETED SPRINT REPORT (user-friendly retrospective) ──
  openSprintReportModal(sprintId) {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    const esc = Utils.escapeHTML;
    const data = this._sprintReportData(sprint);
    const { stats, verdict, destination, multiProject } = data;
    const completedGroups = this._groupTasksByProject(stats.completedTasks);
    const incompleteGroups = this._groupTasksByProject(stats.incompleteTasks);

    const carriedPct = stats.committedCount ? Math.min(100 - stats.completionPct, Math.round((stats.incompleteCount / stats.committedCount) * 100)) : 0;

    // Plain-language summary sentence
    let summary;
    if (!stats.committedCount) {
      summary = 'There were no work items in this sprint, so there is nothing to report yet.';
    } else {
      summary = `The team finished <strong>${stats.completedCount} of ${stats.committedCount}</strong> work item${stats.committedCount === 1 ? '' : 's'}.`;
      if (stats.incompleteCount > 0) {
        summary += ` <strong>${stats.incompleteCount}</strong> unfinished item${stats.incompleteCount === 1 ? ' was' : 's were'} moved to <strong>${esc(destination)}</strong>.`;
      } else {
        summary += ' Nothing had to be carried over. 🎉';
      }
    }

    // Friendly stat cards (only show what has data)
    const statCards = [
      {
        icon: 'fa-circle-check', tone: 'success',
        value: `${stats.completedCount}<small> / ${stats.committedCount}</small>`,
        label: 'Items finished',
        help: stats.bufferCompletedCount > 0 ? `${stats.bufferCompletedCount} finished during the 2-day grace period` : 'Work items marked as done'
      },
      {
        icon: 'fa-arrow-right-arrow-left', tone: stats.incompleteCount ? 'warning' : 'neutral',
        value: `${stats.incompleteCount}`,
        label: 'Carried over',
        help: stats.incompleteCount ? `Moved to ${destination}` : 'Nothing left behind'
      }
    ];
    if (stats.committedPoints > 0) {
      statCards.push({
        icon: 'fa-bolt', tone: 'brand',
        value: `${stats.completedPoints}<small> / ${stats.committedPoints}</small>`,
        label: 'Story points',
        help: `${stats.pointsPct}% of planned effort delivered`
      });
    }
    if (stats.totalTracked > 0 || stats.totalEstimate > 0) {
      statCards.push({
        icon: 'fa-clock', tone: 'violet',
        value: Utils.formatMinutes(stats.totalTracked),
        label: 'Time logged',
        help: stats.totalEstimate ? `Estimated ${Utils.formatMinutes(stats.totalEstimate)}` : 'Total time tracked'
      });
    }
    if (statCards.length < 4) {
      statCards.push({
        icon: 'fa-calendar-days', tone: 'neutral',
        value: `${stats.durationDays}<small> days</small>`,
        label: 'Sprint length',
        help: `Closed on ${stats.completedAtLabel}`
      });
    }

    const renderRow = (t, isRolledOver) => this._renderCompletedSprintTaskRow(t, isRolledOver, {
      sprint,
      isBufferDoneInThisSprint: !isRolledOver && stats.bufferCompletedIds.has(t.id),
      originBufferSprint: !isRolledOver ? (stats.bufferCarryInMap.get(t.id) || null) : null
    });

    const renderGroupList = (groups, isRolledOver) => {
      if (groups.length === 1) {
        return `
          <div class="sc-project-group">
            <div class="sc-task-list">
              ${groups[0].tasks.map(t => renderRow(t, isRolledOver)).join('')}
            </div>
          </div>
        `;
      }
      return `
        <div class="sc-project-groups">
          ${groups.map(group => {
        const grpPts = group.tasks.reduce((s, t) => s + (Number(t.storyPoints) || 0), 0);
        return `
              <div class="sc-project-group">
                <div class="sc-project-group-header">
                  <div class="sc-project-group-left">
                    <span class="sc-dot" style="background: ${group.project.color || '#0057d2'};"></span>
                    <strong>${esc(group.project.name)}</strong>
                    ${group.project.key ? `<span class="sc-proj-key">${esc(group.project.key)}</span>` : ''}
                  </div>
                  <span class="sc-proj-meta">${group.tasks.length} item${group.tasks.length === 1 ? '' : 's'}${grpPts > 0 ? ` · ${grpPts} pts` : ''}</span>
                </div>
                <div class="sc-task-list">
                  ${group.tasks.map(t => renderRow(t, isRolledOver)).join('')}
                </div>
              </div>
            `;
      }).join('')}
        </div>
      `;
    };

    const bodyHTML = `
      <div class="sprint-report-modal srp-v2">
        <section class="srp-hero tone-${verdict.tone}">
          <div class="srp-hero-main">
            <span class="srp-eyebrow"><i class="fa-solid ${verdict.icon}"></i> Sprint finished · ${esc(stats.completedAtLabel)}</span>
            <h3 class="srp-headline">${esc(verdict.title)}</h3>
            <p class="srp-summary">${summary}</p>
            <div class="srp-meta">
              <span title="Started ${esc(data.startTime)} · Ended ${esc(data.endTime)}">
                <i class="fa-regular fa-calendar"></i> ${esc(data.startLabel)} – ${esc(data.endLabel)}
              </span>
              <span><i class="fa-regular fa-hourglass-half"></i> ${stats.durationDays} days</span>
              ${multiProject ? `<span><i class="fa-regular fa-folder-open"></i> ${stats.projectBreakdown.length} projects</span>` : ''}
            </div>
            ${sprint.goal ? `
              <div class="srp-goal">
                <i class="fa-solid fa-bullseye"></i>
                <div><span>Sprint goal</span><p>${esc(sprint.goal)}</p></div>
              </div>
            ` : ''}
          </div>
          <div class="srp-score" aria-label="${stats.completionPct}% of work finished">
            <strong>${stats.completionPct}<small>%</small></strong>
            <span>of work finished</span>
          </div>
        </section>

        ${stats.committedCount ? `
          <section class="srp-progress" aria-label="Progress breakdown">
            <div class="srp-progress-bar">
              <span class="is-done" style="width:${stats.completionPct}%"></span>
              <span class="is-carried" style="width:${carriedPct}%"></span>
            </div>
            <div class="srp-legend">
              <span><i class="srp-swatch is-done"></i> Finished · ${stats.completedCount}</span>
              ${stats.incompleteCount ? `<span><i class="srp-swatch is-carried"></i> Carried over · ${stats.incompleteCount}</span>` : ''}
            </div>
          </section>
        ` : ''}

        <section class="srp-stats">
          ${statCards.map(c => `
            <div class="srp-stat tone-${c.tone}">
              <span class="srp-stat-icon"><i class="fa-solid ${c.icon}"></i></span>
              <div>
                <strong class="srp-stat-value">${c.value}</strong>
                <span class="srp-stat-label">${c.label}</span>
                <span class="srp-stat-help">${esc(c.help)}</span>
              </div>
            </div>
          `).join('')}
        </section>

        ${multiProject ? `
          <details class="srp-section" open>
            <summary>
              <span class="srp-section-title"><i class="fa-solid fa-layer-group"></i> How each project did</span>
              <i class="fa-solid fa-chevron-down srp-chevron"></i>
            </summary>
            <div class="sprint-report-table-wrap">
              <table class="sprint-report-table">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Finished</th>
                    ${stats.committedPoints > 0 ? '<th>Points</th>' : ''}
                    ${stats.totalTracked > 0 ? '<th>Time logged</th>' : ''}
                    <th>Progress</th>
                  </tr>
                </thead>
                <tbody>
                  ${stats.projectBreakdown.map(pb => `
                    <tr>
                      <td>
                        <span class="sc-dot" style="background:${pb.project.color || '#0057d2'};margin-right:6px;"></span>
                        <strong>${esc(pb.project.name)}</strong>
                      </td>
                      <td>${pb.done} of ${pb.total}</td>
                      ${stats.committedPoints > 0 ? `<td>${pb.ptsDone} of ${pb.ptsTotal}</td>` : ''}
                      ${stats.totalTracked > 0 ? `<td>${Utils.formatMinutes(pb.tracked)}</td>` : ''}
                      <td>
                        <div class="sp-table-rate">
                          <div class="sp-mini-bar"><span style="width:${pb.pct}%;background:${pb.project.color || 'var(--sp-brand)'};"></span></div>
                          <strong>${pb.pct}%</strong>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </details>
        ` : ''}

        <details class="srp-section" open>
          <summary>
            <span class="srp-section-title"><i class="fa-solid fa-circle-check is-success"></i> What got done <span class="sp-count-pill is-success">${stats.completedTasks.length}</span></span>
            <i class="fa-solid fa-chevron-down srp-chevron"></i>
          </summary>
          ${completedGroups.length
        ? renderGroupList(completedGroups, false)
        : '<div class="sc-empty-box">No work items were finished in this sprint.</div>'}
        </details>

        ${incompleteGroups.length ? `
          <details class="srp-section" open>
            <summary>
              <span class="srp-section-title"><i class="fa-solid fa-share is-warning"></i> Not finished — moved to ${esc(destination)} <span class="sp-count-pill">${stats.incompleteTasks.length}</span></span>
              <i class="fa-solid fa-chevron-down srp-chevron"></i>
            </summary>
            ${renderGroupList(incompleteGroups, true)}
          </details>
        ` : ''}

        <p class="srp-hint"><i class="fa-regular fa-lightbulb"></i> Tip: click any work item to open its full details.</p>
      </div>
    `;

    Modal.open({
      title: `<i class="fa-solid fa-flag-checkered"></i> Sprint Report · ${esc(sprint.name)}`,
      body: bodyHTML,
      size: 'xl',
      footerButtons: [
        {
          text: '<i class="fa-regular fa-pen-to-square"></i> Edit sprint',
          class: 'btn-ghost',
          onClick: () => {
            Modal.close();
            this.openEditSprintModal(sprint.id);
          }
        },
        {
          text: '<i class="fa-solid fa-rotate-left"></i> Reopen sprint',
          class: 'btn-secondary',
          onClick: () => {
            Modal.confirm(
              'Reopen this sprint?',
              `<strong>${esc(sprint.name)}</strong> will become active again so you can keep working on it.`,
              () => AppState.reopenSprint(sprint.id)
            );
          }
        },
        {
          text: '<i class="fa-solid fa-file-arrow-down"></i> Download PDF',
          class: 'btn-primary',
          onClick: (e) => this.downloadSprintReportPDF(sprint.id, e && e.currentTarget)
        },
        { text: 'Close', class: 'btn-secondary', onClick: () => Modal.close() }
      ]
    });

    setTimeout(() => {
      document.querySelectorAll('.sprint-report-modal [data-completed-task-open]').forEach(row => {
        row.addEventListener('click', () => {
          const tId = row.dataset.completedTaskOpen;
          Modal.close();
          if (tId) TaskModal.openDetail(tId);
        });
      });
    }, 40);
  },

  // ── PDF EXPORT OF COMPLETED SPRINT REPORT ──
  _loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-lazy-src="${src}"]`);
      if (existing && existing.dataset.loaded === 'true') return resolve();
      const el = existing || document.createElement('script');
      el.addEventListener('load', () => { el.dataset.loaded = 'true'; resolve(); }, { once: true });
      el.addEventListener('error', () => { el.remove(); reject(new Error(`Failed to load ${src}`)); }, { once: true });
      if (!existing) {
        el.src = src;
        el.async = true;
        el.dataset.lazySrc = src;
        document.head.appendChild(el);
      }
    });
  },

  async _ensureJsPDF() {
    const ready = () => window.jspdf && window.jspdf.jsPDF && typeof window.jspdf.jsPDF.API.autoTable === 'function';
    if (ready()) return window.jspdf.jsPDF;
    if (!(window.jspdf && window.jspdf.jsPDF)) {
      await this._loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
    }
    if (!ready()) {
      await this._loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js');
    }
    if (!ready()) throw new Error('PDF library unavailable');
    return window.jspdf.jsPDF;
  },

  async downloadSprintReportPDF(sprintId, triggerBtn = null) {
    const sprint = AppState.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    const originalHTML = triggerBtn ? triggerBtn.innerHTML : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Preparing PDF…';
    }

    try {
      const JsPDF = await this._ensureJsPDF();
      this._buildSprintReportPDF(JsPDF, sprint);
      if (typeof Toast !== 'undefined') Toast.success('Sprint report downloaded as PDF.');
    } catch (err) {
      console.warn('[SprintReport] jsPDF unavailable, falling back to print view:', err);
      this._printSprintReportFallback(sprint);
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.innerHTML = originalHTML;
      }
    }
  },

  _buildSprintReportPDF(JsPDF, sprint) {
    const data = this._sprintReportData(sprint);
    const { stats, verdict, destination, multiProject } = data;

    // Standard PDF fonts only support Latin-1 — normalise common Unicode punctuation.
    const clean = (v) => String(v == null ? '' : v)
      .replace(/[\u2014\u2013]/g, '-')
      .replace(/[\u2192\u2794\u279C]/g, '->')
      .replace(/[\u00B7\u2022]/g, '|')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2026/g, '...')
      .replace(/[^\x00-\xFF]/g, '');

    const doc = new JsPDF({ unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const M = 40;
    const contentW = pageW - M * 2;

    const BRAND = [0, 87, 210];
    const INK = [29, 45, 62];
    const MUTED = [91, 115, 139];
    const LINE = [221, 227, 234];
    const toneRGB = {
      success: [16, 126, 62], warning: [180, 83, 9], danger: [187, 0, 0], neutral: [71, 94, 117]
    };
    const toneColor = toneRGB[verdict.tone] || toneRGB.neutral;

    // ── Header band ──
    doc.setFillColor(...BRAND);
    doc.rect(0, 0, pageW, 92, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text('SPRINT REPORT', M, 34);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    const titleLines = doc.splitTextToSize(clean(sprint.name), contentW - 120);
    doc.text(titleLines[0], M, 60);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(clean(`${data.startLabel} - ${data.endLabel}  |  ${stats.durationDays} days  |  Closed ${stats.completedAtLabel}`), M, 78);
    doc.text(clean(`Generated ${Utils.formatDate(new Date().toISOString())}`), pageW - M, 34, { align: 'right' });

    let y = 122;

    // ── Verdict + score ──
    doc.setDrawColor(...LINE);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(M, y, contentW, 86, 6, 6, 'FD');
    doc.setFillColor(...toneColor);
    doc.rect(M, y, 4, 86, 'F');

    doc.setTextColor(...toneColor);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(30);
    doc.text(`${stats.completionPct}%`, pageW - M - 18, y + 44, { align: 'right' });
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED);
    doc.text('of work finished', pageW - M - 18, y + 60, { align: 'right' });

    doc.setTextColor(...INK);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(clean(verdict.title), M + 18, y + 26);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...MUTED);
    let summaryText;
    if (!stats.committedCount) {
      summaryText = 'There were no work items in this sprint.';
    } else {
      summaryText = `The team finished ${stats.completedCount} of ${stats.committedCount} work items.`;
      summaryText += stats.incompleteCount
        ? ` ${stats.incompleteCount} unfinished item${stats.incompleteCount === 1 ? ' was' : 's were'} moved to ${destination}.`
        : ' Nothing had to be carried over.';
    }
    doc.text(doc.splitTextToSize(clean(summaryText), contentW - 150), M + 18, y + 44);

    // progress bar
    if (stats.committedCount) {
      const barX = M + 18;
      const barY = y + 66;
      const barW = contentW - 150;
      doc.setFillColor(230, 234, 239);
      doc.roundedRect(barX, barY, barW, 7, 3.5, 3.5, 'F');
      const doneW = barW * (stats.completionPct / 100);
      if (doneW > 0) {
        doc.setFillColor(16, 126, 62);
        doc.roundedRect(barX, barY, Math.max(doneW, 7), 7, 3.5, 3.5, 'F');
      }
    }
    y += 104;

    // ── Goal ──
    if (sprint.goal) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...MUTED);
      doc.text('SPRINT GOAL', M, y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(...INK);
      const goalLines = doc.splitTextToSize(clean(sprint.goal), contentW);
      doc.text(goalLines, M, y + 15);
      y += 15 + goalLines.length * 13 + 12;
    }

    // ── Stat boxes ──
    const boxes = [
      { label: 'Items finished', value: `${stats.completedCount} / ${stats.committedCount}` },
      { label: 'Carried over', value: `${stats.incompleteCount}` }
    ];
    if (stats.committedPoints > 0) boxes.push({ label: 'Story points', value: `${stats.completedPoints} / ${stats.committedPoints}` });
    if (stats.totalTracked > 0 || stats.totalEstimate > 0) boxes.push({ label: 'Time logged', value: Utils.formatMinutes(stats.totalTracked) });
    if (boxes.length < 4) boxes.push({ label: 'Sprint length', value: `${stats.durationDays} days` });

    const gap = 10;
    const boxW = (contentW - gap * (boxes.length - 1)) / boxes.length;
    boxes.forEach((b, i) => {
      const bx = M + i * (boxW + gap);
      doc.setDrawColor(...LINE);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(bx, y, boxW, 52, 5, 5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(...INK);
      doc.text(clean(b.value), bx + 12, y + 24);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...MUTED);
      doc.text(clean(b.label), bx + 12, y + 40);
    });
    y += 72;

    const sectionTitle = (text, color = INK) => {
      if (y > pageH - 100) { doc.addPage(); y = M + 10; }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(...color);
      doc.text(clean(text), M, y);
      y += 8;
    };

    const tableDefaults = {
      margin: { left: M, right: M, bottom: 48 },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 5, textColor: INK, lineColor: LINE, lineWidth: 0.5, overflow: 'linebreak' },
      headStyles: { fillColor: [241, 244, 248], textColor: MUTED, fontStyle: 'bold', fontSize: 8 },
      alternateRowStyles: { fillColor: [251, 252, 253] },
      theme: 'grid'
    };

    const projectName = (t) => {
      const p = AppState.projects.find(pr => pr.id === t.projectId);
      return p ? p.name : '-';
    };

    // ── Project breakdown ──
    if (multiProject) {
      sectionTitle('How each project did');
      const head = ['Project', 'Finished'];
      if (stats.committedPoints > 0) head.push('Points');
      head.push('Progress');
      doc.autoTable({
        ...tableDefaults,
        startY: y,
        head: [head],
        body: stats.projectBreakdown.map(pb => {
          const row = [clean(pb.project.name), `${pb.done} of ${pb.total}`];
          if (stats.committedPoints > 0) row.push(`${pb.ptsDone} of ${pb.ptsTotal}`);
          row.push(`${pb.pct}%`);
          return row;
        })
      });
      y = doc.lastAutoTable.finalY + 24;
    }

    // ── Finished items ──
    sectionTitle(`What got done (${stats.completedTasks.length})`, [16, 126, 62]);
    if (stats.completedTasks.length) {
      doc.autoTable({
        ...tableDefaults,
        startY: y,
        head: [['ID', 'Work item', 'Project', 'Priority', 'Points']],
        body: stats.completedTasks.map(t => [
          clean(t.key || ''),
          clean(t.title || 'Untitled') + (stats.bufferCompletedIds.has(t.id) ? '  (finished in grace period)' : ''),
          clean(projectName(t)),
          clean(this._humanStatus(t.priority)),
          t.storyPoints ? String(t.storyPoints) : '-'
        ]),
        columnStyles: { 0: { cellWidth: 56, fontStyle: 'bold' }, 1: { cellWidth: 'auto' }, 4: { halign: 'center', cellWidth: 42 } }
      });
      y = doc.lastAutoTable.finalY + 24;
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(9.5);
      doc.setTextColor(...MUTED);
      doc.text('No work items were finished in this sprint.', M, y + 10);
      y += 34;
    }

    // ── Carried-over items ──
    if (stats.incompleteTasks.length) {
      sectionTitle(`Not finished - moved to ${destination} (${stats.incompleteTasks.length})`, [180, 83, 9]);
      doc.autoTable({
        ...tableDefaults,
        startY: y,
        head: [['ID', 'Work item', 'Project', 'Status', 'Points']],
        body: stats.incompleteTasks.map(t => [
          clean(t.key || ''),
          clean(t.title || 'Untitled'),
          clean(projectName(t)),
          clean(this._humanStatus(t.status)),
          t.storyPoints ? String(t.storyPoints) : '-'
        ]),
        columnStyles: { 0: { cellWidth: 56, fontStyle: 'bold' }, 1: { cellWidth: 'auto' }, 4: { halign: 'center', cellWidth: 42 } }
      });
    }

    // ── Footer on every page ──
    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setDrawColor(...LINE);
      doc.line(M, pageH - 32, pageW - M, pageH - 32);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...MUTED);
      doc.text(clean(`TaskForge | ${sprint.name}`), M, pageH - 18);
      doc.text(`Page ${i} of ${pages}`, pageW - M, pageH - 18, { align: 'right' });
    }

    const safeName = clean(sprint.name).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'sprint';
    doc.save(`${safeName}-report.pdf`);
  },

  // Offline fallback: open a clean, printable report and let the browser "Save as PDF".
  _printSprintReportFallback(sprint) {
    const esc = Utils.escapeHTML;
    const data = this._sprintReportData(sprint);
    const { stats, verdict, destination } = data;
    const projectName = (t) => (AppState.projects.find(p => p.id === t.projectId) || {}).name || '-';
    const rows = (list, rolled) => list.map(t => `
      <tr>
        <td><b>${esc(t.key || '')}</b></td>
        <td>${esc(t.title || 'Untitled')}</td>
        <td>${esc(projectName(t))}</td>
        <td>${esc(rolled ? this._humanStatus(t.status) : this._humanStatus(t.priority))}</td>
        <td>${t.storyPoints || '-'}</td>
      </tr>`).join('');

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sprint.name)} - Sprint Report</title>
      <style>
        body{font-family:Segoe UI,Arial,sans-serif;color:#1d2d3e;margin:32px;}
        h1{margin:0 0 4px;font-size:22px} .muted{color:#5b738b;font-size:12px}
        .hero{border:1px solid #dde3ea;border-left:4px solid #0057d2;border-radius:6px;padding:14px 18px;margin:18px 0;display:flex;justify-content:space-between;gap:20px}
        .pct{font-size:32px;font-weight:700;color:#0057d2;text-align:right}
        .stats{display:flex;gap:10px;margin-bottom:18px}.stat{flex:1;border:1px solid #dde3ea;border-radius:6px;padding:10px 12px}
        .stat b{display:block;font-size:18px} h2{font-size:14px;margin:20px 0 8px}
        table{width:100%;border-collapse:collapse;font-size:12px} th,td{border:1px solid #dde3ea;padding:6px 8px;text-align:left} th{background:#f1f4f8;color:#5b738b}
        @media print{body{margin:12mm}}
      </style></head><body>
      <div class="muted">SPRINT REPORT</div>
      <h1>${esc(sprint.name)}</h1>
      <div class="muted">${esc(data.startLabel)} – ${esc(data.endLabel)} · ${stats.durationDays} days · Closed ${esc(stats.completedAtLabel)}</div>
      <div class="hero"><div><b>${esc(verdict.title)}</b><p class="muted">The team finished ${stats.completedCount} of ${stats.committedCount} work items.${stats.incompleteCount ? ` ${stats.incompleteCount} moved to ${esc(destination)}.` : ''}</p>${sprint.goal ? `<p><b>Goal:</b> ${esc(sprint.goal)}</p>` : ''}</div>
      <div><div class="pct">${stats.completionPct}%</div><div class="muted">of work finished</div></div></div>
      <div class="stats">
        <div class="stat"><b>${stats.completedCount} / ${stats.committedCount}</b><span class="muted">Items finished</span></div>
        <div class="stat"><b>${stats.incompleteCount}</b><span class="muted">Carried over</span></div>
        ${stats.committedPoints > 0 ? `<div class="stat"><b>${stats.completedPoints} / ${stats.committedPoints}</b><span class="muted">Story points</span></div>` : ''}
        ${stats.totalTracked > 0 ? `<div class="stat"><b>${esc(Utils.formatMinutes(stats.totalTracked))}</b><span class="muted">Time logged</span></div>` : ''}
      </div>
      <h2>What got done (${stats.completedTasks.length})</h2>
      ${stats.completedTasks.length ? `<table><thead><tr><th>ID</th><th>Work item</th><th>Project</th><th>Priority</th><th>Points</th></tr></thead><tbody>${rows(stats.completedTasks, false)}</tbody></table>` : '<p class="muted">No work items were finished.</p>'}
      ${stats.incompleteTasks.length ? `<h2>Not finished – moved to ${esc(destination)} (${stats.incompleteTasks.length})</h2><table><thead><tr><th>ID</th><th>Work item</th><th>Project</th><th>Status</th><th>Points</th></tr></thead><tbody>${rows(stats.incompleteTasks, true)}</tbody></table>` : ''}
      <script>window.onload=function(){setTimeout(function(){window.print();},250);};<\/script>
      </body></html>`;

    const win = window.open('', '_blank');
    if (!win) {
      if (typeof Toast !== 'undefined') Toast.warning('Please allow pop-ups to download the sprint report.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    if (typeof Toast !== 'undefined') Toast.info('In the print dialog, choose "Save as PDF" to download the report.');
  }
};
