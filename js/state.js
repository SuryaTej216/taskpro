/**
 * TaskForge - Reactive Central Application State & Undo/Redo Engine
 */

const AppState = {
  // In-memory data collections
  projects: [],
  tasks: [],
  epics: [],
  sprints: [],
  labels: [],
  goals: [],
  comments: [],
  activity: [],
  notifications: [],
  settings: {},

  // UI state
  currentView: 'dashboard',
  selectedProjectId: null, // null means "All Projects"
  selectedTaskId: null,
  searchQuery: '',
  activeFilters: {
    status: [],
    priority: [],
    type: [],
    labels: [],
    sprintId: null
  },

  // Undo / Redo Stacks
  undoStack: [],
  redoStack: [],
  maxHistorySize: 30,

  // Event Listeners (Pub/Sub)
  listeners: {},

  /**
   * Initializes state from StorageService
   */
  init() {
    StorageService.initDemoDataIfFirstTime();

    this.projects = StorageService.get(StorageService.KEYS.PROJECTS, []);
    this.tasks = StorageService.get(StorageService.KEYS.TASKS, []);
    this.epics = StorageService.get(StorageService.KEYS.EPICS, []);
    this.sprints = StorageService.get(StorageService.KEYS.SPRINTS, []);
    this.labels = StorageService.get(StorageService.KEYS.LABELS, []);
    this.goals = StorageService.get(StorageService.KEYS.GOALS, []);
    this.comments = StorageService.get(StorageService.KEYS.COMMENTS, []);
    this.activity = StorageService.get(StorageService.KEYS.ACTIVITY, []);
    this.notifications = StorageService.get(StorageService.KEYS.NOTIFICATIONS, []);
    this.settings = StorageService.get(StorageService.KEYS.SETTINGS, {
      theme: 'light',
      soundEffects: true,
      autoSyncChecklistSubtasks: true
    });
    if (this.settings.autoSyncChecklistSubtasks === undefined) {
      this.settings.autoSyncChecklistSubtasks = true;
    }

    // Heal any task references left dangling by previously deleted sprints
    const validSprintIds = new Set((this.sprints || []).map(s => s.id));
    let sprintRefsCleaned = false;
    this.tasks.forEach(t => {
      if (t.sprintId && !validSprintIds.has(t.sprintId)) {
        t.sprintId = null;
        sprintRefsCleaned = true;
      }
      if (t.bufferSprintId && !validSprintIds.has(t.bufferSprintId)) {
        t.bufferSprintId = null;
        t.bufferTargetSprintId = null;
        t.bufferEndsAt = null;
        sprintRefsCleaned = true;
      }
      if (t.bufferTargetSprintId && !validSprintIds.has(t.bufferTargetSprintId)) {
        t.bufferTargetSprintId = null;
        sprintRefsCleaned = true;
      }
      if (t.completedInSprintId && !validSprintIds.has(t.completedInSprintId)) {
        t.completedInSprintId = null;
        sprintRefsCleaned = true;
      }
      if (Array.isArray(t.failedSprintIds)) {
        const filtered = t.failedSprintIds.filter(id => validSprintIds.has(id));
        if (filtered.length !== t.failedSprintIds.length) {
          t.failedSprintIds = filtered;
          sprintRefsCleaned = true;
        }
      }
    });

    // Ensure all subtasks have default 1 story points if unset or 0
    let subtasksUpdated = sprintRefsCleaned;
    this.tasks.forEach(t => {
      if ((t.type === 'subtask' || t.parentId) && (t.storyPoints === undefined || t.storyPoints === null || t.storyPoints === 0)) {
        t.storyPoints = 1;
        subtasksUpdated = true;
      }
    });
    // Ensure WEB-2 has type 'improvement' so user immediately sees vibrant improvement badge on row 2
    const web2Task = this.tasks.find(t => t.key === 'WEB-2');
    if (web2Task && web2Task.type !== 'improvement') {
      web2Task.type = 'improvement';
      subtasksUpdated = true;
    }
    const web6Task = this.tasks.find(t => t.key === 'WEB-6');
    if (web6Task && web6Task.type !== 'improvement') {
      web6Task.type = 'improvement';
      subtasksUpdated = true;
    }
    if (subtasksUpdated) {
      StorageService.set(StorageService.KEYS.TASKS, this.tasks);
    }

    // Reconcile saved stories with their subtasks before the first view renders.
    if (typeof Automations !== 'undefined') {
      const parentIds = new Set(this.tasks.filter(t => t.parentId).map(t => t.parentId));
      parentIds.forEach(parentId => Automations.updateParentProgress(parentId, true));
    }

    // Apply saved theme (default light per SAP Analysis design.md)
    document.documentElement.setAttribute('data-theme', this.settings.theme || 'light');
  },

  /**
   * Completely wipes all local storage and resets memory state to a clean slate
   */
  wipeAndReset() {
    StorageService.wipeAllData();
    this.projects = [];
    this.tasks = [];
    this.epics = [];
    this.sprints = [];
    this.labels = [];
    this.goals = [];
    this.comments = [];
    this.activity = [];
    this.notifications = [];
    this.selectedProjectId = null;
    this.activeTimer = null;
    if (typeof Sidebar !== 'undefined') {
      Sidebar.render();
      if (typeof Sidebar.updateStorageWidget === 'function') {
        Sidebar.updateStorageWidget();
      }
    }
    this.emit('tasks:changed', { action: 'wipe' });
    this.emit('projects:changed', {});
    this.emit('activity:changed', {});
  },

  /**
   * Subscribes to state change events
   * @param {string} event 
   * @param {Function} callback 
   */
  subscribe(event, callback) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(callback);
    return () => this.unsubscribe(event, callback);
  },

  unsubscribe(event, callback) {
    if (this.listeners[event]) {
      this.listeners[event] = this.listeners[event].filter(cb => cb !== callback);
    }
  },

  /**
   * Emits an event to all subscribers
   * @param {string} event 
   * @param {any} data 
   */
  emit(event, data = {}) {
    if (this.listeners[event]) {
      this.listeners[event].forEach(cb => {
        try {
          cb(data);
        } catch (err) {
          console.error(`Error in event listener for "${event}"`, err);
        }
      });
    }
  },

  /**
   * Saves current state snapshot to undo stack
   * @param {string} description 
   */
  recordUndoAction(description, reverseFn, forwardFn) {
    this.undoStack.push({ description, reverseFn, forwardFn });
    if (this.undoStack.length > this.maxHistorySize) {
      this.undoStack.shift();
    }
    this.redoStack = []; // Clear redo stack on new action
    this.emit('history:changed', { canUndo: this.canUndo(), canRedo: this.canRedo() });
  },

  canUndo() { return this.undoStack.length > 0; },
  canRedo() { return this.redoStack.length > 0; },

  undo() {
    if (!this.canUndo()) return;
    const action = this.undoStack.pop();
    action.reverseFn();
    this.redoStack.push(action);
    this.emit('history:changed', { canUndo: this.canUndo(), canRedo: this.canRedo() });
    Toast.info(`Undo: ${action.description}`);
  },

  redo() {
    if (!this.canRedo()) return;
    const action = this.redoStack.pop();
    action.forwardFn();
    this.undoStack.push(action);
    this.emit('history:changed', { canUndo: this.canUndo(), canRedo: this.canRedo() });
    Toast.info(`Redo: ${action.description}`);
  },

  // -------------------------------------------------------------
  // TASK MUTATIONS
  // -------------------------------------------------------------

  /**
   * Generates next task key e.g. "WEB-7"
   * @param {string} projectId 
   * @returns {string}
   */
  getNextTaskKey(projectId) {
    const project = this.projects.find(p => p.id === projectId) || this.projects[0];
    const prefix = project ? project.key : 'TASK';
    const projectTasks = this.tasks.filter(t => t.projectId === projectId || (t.key && t.key.startsWith(prefix)));
    let highestNum = 0;
    projectTasks.forEach(t => {
      if (t.key) {
        const parts = t.key.split('-');
        const num = parseInt(parts[1], 10);
        if (!isNaN(num) && num > highestNum) highestNum = num;
      }
    });
    return `${prefix}-${highestNum + 1}`;
  },

  /**
   * Creates a new task
   * @param {Object} taskData 
   * @returns {Object}
   */
  createTask(taskData) {
    const now = new Date().toISOString();
    const taskType = taskData.type || 'task';
    const isSubtask = taskType === 'subtask' || (taskData.parentId && (!taskData.type || taskData.type === 'subtask'));

    let storyPoints = 0;
    if (taskData.storyPoints !== undefined && taskData.storyPoints !== null && taskData.storyPoints !== '') {
      storyPoints = parseInt(taskData.storyPoints, 10);
      if (isNaN(storyPoints)) storyPoints = isSubtask ? 1 : 0;
    } else {
      storyPoints = isSubtask ? 1 : 0;
    }

    const newTask = {
      id: Utils.generateId('task_'),
      key: taskData.key || this.getNextTaskKey(taskData.projectId),
      projectId: taskData.projectId || (this.projects[0] ? this.projects[0].id : 'proj_default'),
      parentId: taskData.parentId || null,
      epicId: taskData.epicId || null,
      sprintId: taskData.sprintId || null,
      type: taskType,
      title: taskData.title.trim(),
      description: taskData.description || '',
      status: taskData.status || 'todo',
      priority: taskData.priority || 'medium',
      labels: Array.isArray(taskData.labels) ? taskData.labels : [],
      dueDate: taskData.dueDate || null,
      startDate: taskData.startDate || null,
      plannedDate: taskData.plannedDate || null,
      estimate: parseInt(taskData.estimate, 10) || 0,
      trackedTime: parseInt(taskData.trackedTime, 10) || 0,
      storyPoints: storyPoints,
      dependencies: Array.isArray(taskData.dependencies) ? taskData.dependencies : [],
      checklist: Array.isArray(taskData.checklist) ? taskData.checklist : [],
      mergeChecklistAndSubtasks: taskData.mergeChecklistAndSubtasks !== undefined ? !!taskData.mergeChecklistAndSubtasks : false,
      failedSprintIds: Array.isArray(taskData.failedSprintIds) ? [...new Set(taskData.failedSprintIds)] : [],
      completedInSprintId: taskData.status === 'done' && taskData.sprintId ? taskData.sprintId : (taskData.completedInSprintId || null),
      createdAt: now,
      updatedAt: now,
      completedAt: taskData.status === 'done' ? now : null,
      archived: false
    };

    this.tasks.push(newTask);
    StorageService.set(StorageService.KEYS.TASKS, this.tasks);

    this.addActivityLog(newTask.id, 'created', `Created task ${newTask.key}`);

    // Automation trigger for subtask
    if (newTask.parentId && typeof Automations !== 'undefined') {
      Automations.updateParentProgress(newTask.parentId);
    }

    // Undo support
    this.recordUndoAction(
      `Create task ${newTask.key}`,
      () => this.deleteTask(newTask.id, false, false),
      () => {
        this.tasks.push(newTask);
        StorageService.set(StorageService.KEYS.TASKS, this.tasks);
        this.emit('tasks:changed', { action: 'create', task: newTask });
      }
    );

    this.emit('tasks:changed', { action: 'create', task: newTask });
    if (this.settings.soundEffects) Utils.playSound('success');
    return newTask;
  },

  /**
   * Updates an existing task
   * @param {string} taskId 
   * @param {Object} updates 
   * @returns {Object|null}
   */
  updateTask(taskId, updates) {
    const taskIndex = this.tasks.findIndex(t => t.id === taskId);
    if (taskIndex === -1) return null;

    const oldTask = { ...this.tasks[taskIndex] };
    const now = new Date().toISOString();

    // Automatically record completion timestamp & sprint if transitioned to done
    if (updates.status && updates.status === 'done' && oldTask.status !== 'done') {
      updates.completedAt = now;
      const activeSprintId = updates.sprintId !== undefined ? updates.sprintId : oldTask.sprintId;
      if (activeSprintId) {
        updates.completedInSprintId = activeSprintId;
        if (Array.isArray(oldTask.failedSprintIds) && oldTask.failedSprintIds.includes(activeSprintId)) {
          updates.failedSprintIds = oldTask.failedSprintIds.filter(id => id !== activeSprintId);
        }
      } else if (oldTask.bufferSprintId || oldTask.bufferTargetSprintId) {
        const bufferSprint = oldTask.bufferSprintId ? this.sprints.find(s => s.id === oldTask.bufferSprintId) : null;
        const targetId = this.resolveBufferTargetSprintId(oldTask, bufferSprint);
        if (targetId) {
          updates.sprintId = targetId;
          updates.completedInSprintId = targetId;
        }
      }
      if (oldTask.bufferSprintId || oldTask.bufferTargetSprintId || oldTask.bufferEndsAt) {
        updates.bufferSprintId = null;
        updates.bufferTargetSprintId = null;
        updates.bufferEndsAt = null;
      }
      if (this.settings.soundEffects) Utils.playSound('success');
    } else if (updates.status && updates.status !== 'done' && oldTask.status === 'done') {
      updates.completedAt = null;
      updates.completedInSprintId = null;
    }

    // Never keep a dangling sprintId or assign an already-done task to a sprint
    if (updates.sprintId !== undefined && updates.sprintId !== null) {
      if (updates.sprintId && !this.sprints.some(s => s.id === updates.sprintId)) {
        updates = { ...updates, sprintId: null };
      } else {
        const nextStatus = updates.status !== undefined ? updates.status : oldTask.status;
        if (updates.sprintId !== oldTask.sprintId && oldTask.status === 'done' && nextStatus === 'done') {
          updates = { ...updates };
          delete updates.sprintId;
        }
      }
    }

    // Clear buffer state if user manually assigns the task into a sprint
    if (updates.sprintId && updates.sprintId !== oldTask.sprintId && (oldTask.bufferSprintId || oldTask.bufferTargetSprintId)) {
      updates.bufferSprintId = null;
      updates.bufferTargetSprintId = null;
      updates.bufferEndsAt = null;
    }

    const updatedTask = {
      ...oldTask,
      ...updates,
      updatedAt: now
    };

    this.tasks[taskIndex] = updatedTask;
    StorageService.set(StorageService.KEYS.TASKS, this.tasks);

    // Record comprehensive audit activity
    if (updates.status && updates.status !== oldTask.status) {
      this.addActivityLog(taskId, 'status_changed', `Status changed from ${oldTask.status.toUpperCase()} to ${updates.status.toUpperCase()}`);
    }
    if (updates.priority && updates.priority !== oldTask.priority) {
      this.addActivityLog(taskId, 'priority_changed', `Priority changed from ${oldTask.priority.toUpperCase()} to ${updates.priority.toUpperCase()}`);
    }
    if (updates.sprintId !== undefined && updates.sprintId !== oldTask.sprintId) {
      const sprint = this.sprints.find(s => s.id === updates.sprintId);
      const sprintName = sprint ? sprint.name : 'Backlog';
      this.addActivityLog(taskId, 'sprint_changed', `Moved to ${sprintName}`);
    }
    if (updates.title && updates.title !== oldTask.title) {
      this.addActivityLog(taskId, 'title_changed', `Renamed task to "${updates.title}"`);
    }
    if (updates.type && updates.type !== oldTask.type) {
      this.addActivityLog(taskId, 'type_changed', `Changed issue type to ${updates.type.toUpperCase()}`);
    }
    if (updates.dueDate !== undefined && updates.dueDate !== oldTask.dueDate) {
      const dateStr = updates.dueDate ? Utils.formatDate(updates.dueDate) : 'None';
      this.addActivityLog(taskId, 'due_changed', `Due date set to ${dateStr}`);
    }
    if (updates.startDate !== undefined && updates.startDate !== oldTask.startDate) {
      const dateStr = updates.startDate ? Utils.formatDate(updates.startDate) : 'None';
      this.addActivityLog(taskId, 'start_changed', `Start date set to ${dateStr}`);
    }
    if (updates.storyPoints !== undefined && updates.storyPoints !== oldTask.storyPoints) {
      this.addActivityLog(taskId, 'points_changed', `Story points updated to ${updates.storyPoints} pts`);
    }
    if (updates.trackedTime !== undefined && updates.trackedTime !== oldTask.trackedTime) {
      const diffMins = updates.trackedTime - (oldTask.trackedTime || 0);
      if (diffMins > 0) {
        this.addActivityLog(taskId, 'time_logged', `Logged ${diffMins}m of work (Total: ${updates.trackedTime}m)`);
      }
    }
    if (updates.checklist && oldTask.checklist && updates.checklist.length > oldTask.checklist.length) {
      const addedCount = updates.checklist.length - oldTask.checklist.length;
      this.addActivityLog(taskId, 'checklist_added', `Added ${addedCount} checklist item(s)`);
    }

    // Trigger local automations
    if (typeof Automations !== 'undefined') {
      Automations.onTaskUpdated(updatedTask, oldTask);
    }

    this.emit('tasks:changed', { action: 'update', task: updatedTask, oldTask });
    return updatedTask;
  },

  /**
   * Deletes a task and its subtasks
   * @param {string} taskId 
   * @param {boolean} recordUndo 
   * @param {boolean} askConfirm 
   */
  deleteTask(taskId, recordUndo = true, askConfirm = false) {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task) return;

    const performDelete = () => {
      // Find subtasks of this task
      const childSubtasks = this.tasks.filter(t => t.parentId === taskId);
      const allToDeleteIds = new Set([taskId, ...childSubtasks.map(c => c.id)]);

      this.tasks = this.tasks.filter(t => !allToDeleteIds.has(t.id));
      StorageService.set(StorageService.KEYS.TASKS, this.tasks);

      // If deleted task was a subtask, recalculate parent progress
      if (task.parentId && typeof Automations !== 'undefined') {
        Automations.updateParentProgress(task.parentId);
      }

      if (recordUndo) {
        this.recordUndoAction(
          `Delete task ${task.key}`,
          () => {
            this.tasks.push(task, ...childSubtasks);
            StorageService.set(StorageService.KEYS.TASKS, this.tasks);
            if (task.parentId && typeof Automations !== 'undefined') {
              Automations.updateParentProgress(task.parentId);
            }
            this.emit('tasks:changed', { action: 'restore', task });
          },
          () => this.deleteTask(taskId, false, false)
        );
      }

      this.emit('tasks:changed', { action: 'delete', taskId });
      Toast.info(`Deleted ${task.key}${childSubtasks.length > 0 ? ` and ${childSubtasks.length} subtask(s)` : ''}`);
    };

    if (askConfirm) {
      Modal.confirm(
        'Delete Task',
        `Are you sure you want to delete task ${task.key} ("${Utils.escapeHTML(task.title)}")?`,
        performDelete
      );
    } else {
      performDelete();
    }
  },

  /**
   * Performs an atomic bulk update across multiple tasks with a single undo action and event emit
   * @param {Array<string>} taskIds
   * @param {Object} updates
   * @returns {number} Count of updated tasks
   */
  bulkUpdateTasks(taskIds, updates) {
    if (!Array.isArray(taskIds) || taskIds.length === 0) return 0;
    const idSet = new Set(taskIds);
    const now = new Date().toISOString();
    const previousStates = [];
    let updatedCount = 0;

    // Normalize dangling sprintId up front
    const assigningToSprintId = updates.sprintId !== undefined ? updates.sprintId : undefined;
    const validSprintIds = assigningToSprintId ? new Set(this.sprints.map(s => s.id)) : null;
    const sanitizedUpdates = (assigningToSprintId && !validSprintIds.has(assigningToSprintId))
      ? { ...updates, sprintId: null }
      : updates;

    this.tasks = this.tasks.map(t => {
      if (!idSet.has(t.id)) return t;

      // Do not allow assigning already-completed (done) tasks into a different sprint
      const nextStatus = sanitizedUpdates.status !== undefined ? sanitizedUpdates.status : t.status;
      if (sanitizedUpdates.sprintId && sanitizedUpdates.sprintId !== t.sprintId && t.status === 'done' && nextStatus === 'done') {
        const withoutSprint = { ...sanitizedUpdates };
        delete withoutSprint.sprintId;
        if (Object.keys(withoutSprint).length === 0) return t;
        previousStates.push({ ...t });
        updatedCount++;
        return { ...t, ...withoutSprint, updatedAt: now };
      }

      previousStates.push({ ...t });
      updatedCount++;

      const updated = { ...t, ...sanitizedUpdates, updatedAt: now };

      // Clear buffer state when manually assigning the task into a sprint
      if (sanitizedUpdates.sprintId && sanitizedUpdates.sprintId !== t.sprintId && (t.bufferSprintId || t.bufferTargetSprintId || t.bufferEndsAt)) {
        updated.bufferSprintId = null;
        updated.bufferTargetSprintId = null;
        updated.bufferEndsAt = null;
      }

      // Handle status completion timestamp & sprint tracking
      if (sanitizedUpdates.status && sanitizedUpdates.status === 'done' && t.status !== 'done') {
        updated.completedAt = now;
        const activeSprintId = updates.sprintId !== undefined ? updates.sprintId : t.sprintId;
        if (activeSprintId) {
          updated.completedInSprintId = activeSprintId;
          if (Array.isArray(updated.failedSprintIds)) {
            updated.failedSprintIds = updated.failedSprintIds.filter(id => id !== activeSprintId);
          }
        } else if (t.bufferSprintId || t.bufferTargetSprintId) {
          const bufferSprint = t.bufferSprintId ? this.sprints.find(s => s.id === t.bufferSprintId) : null;
          const targetId = this.resolveBufferTargetSprintId(t, bufferSprint);
          if (targetId) {
            updated.sprintId = targetId;
            updated.completedInSprintId = targetId;
          }
        }
        if (t.bufferSprintId || t.bufferTargetSprintId || t.bufferEndsAt) {
          updated.bufferSprintId = null;
          updated.bufferTargetSprintId = null;
          updated.bufferEndsAt = null;
        }
      } else if (updates.status && updates.status !== 'done' && t.status === 'done') {
        updated.completedAt = null;
        updated.completedInSprintId = null;
      }

      return updated;
    });

    if (updatedCount > 0) {
      StorageService.set(StorageService.KEYS.TASKS, this.tasks);

      if (updates.status === 'done' && this.settings.soundEffects) {
        Utils.playSound('success');
      }

      // Record single undo action for the entire bulk update
      this.recordUndoAction(
        `Bulk update ${updatedCount} task(s)`,
        () => {
          const prevMap = new Map(previousStates.map(p => [p.id, p]));
          this.tasks = this.tasks.map(t => prevMap.has(t.id) ? prevMap.get(t.id) : t);
          StorageService.set(StorageService.KEYS.TASKS, this.tasks);
          if (typeof Automations !== 'undefined') {
            Automations.recalculateParentsForTasks(taskIds);
          }
          this.emit('tasks:changed', { action: 'bulk_undo' });
        },
        () => this.bulkUpdateTasks(taskIds, updates)
      );

      if (typeof Automations !== 'undefined') {
        Automations.recalculateParentsForTasks(taskIds);
      }

      this.emit('tasks:changed', { action: 'bulk_update', count: updatedCount });
    }

    return updatedCount;
  },

  /**
   * Performs an atomic bulk delete across multiple tasks and their subtasks
   * @param {Array<string>} taskIds
   * @param {boolean} recordUndo
   * @returns {number} Count of deleted tasks
   */
  bulkDeleteTasks(taskIds, recordUndo = true) {
    if (!Array.isArray(taskIds) || taskIds.length === 0) return 0;
    const parentIdSet = new Set(taskIds);

    // Also collect any child subtasks belonging to these tasks
    const childSubtasks = this.tasks.filter(t => t.parentId && parentIdSet.has(t.parentId));
    const allToDeleteIds = new Set([...taskIds, ...childSubtasks.map(c => c.id)]);

    const deletedTasks = this.tasks.filter(t => allToDeleteIds.has(t.id));
    if (deletedTasks.length === 0) return 0;
    const affectedParentIds = new Set(
      deletedTasks
        .map(t => t.parentId)
        .filter(parentId => parentId && !allToDeleteIds.has(parentId))
    );

    this.tasks = this.tasks.filter(t => !allToDeleteIds.has(t.id));
    StorageService.set(StorageService.KEYS.TASKS, this.tasks);

    if (typeof Automations !== 'undefined') {
      affectedParentIds.forEach(parentId => Automations.updateParentProgress(parentId));
    }

    if (recordUndo) {
      this.recordUndoAction(
        `Bulk delete ${deletedTasks.length} task(s)`,
        () => {
          this.tasks.push(...deletedTasks);
          StorageService.set(StorageService.KEYS.TASKS, this.tasks);
          if (typeof Automations !== 'undefined') {
            affectedParentIds.forEach(parentId => Automations.updateParentProgress(parentId));
          }
          this.emit('tasks:changed', { action: 'restore' });
        },
        () => this.bulkDeleteTasks(taskIds, false)
      );
    }

    this.emit('tasks:changed', { action: 'bulk_delete', count: deletedTasks.length });
    return deletedTasks.length;
  },

  /**
   * Bulk duplicates multiple tasks at once
   * @param {Array<string>} taskIds
   * @returns {Array<Object>} Created copies
   */
  bulkDuplicateTasks(taskIds) {
    if (!Array.isArray(taskIds) || taskIds.length === 0) return [];
    const idSet = new Set(taskIds);
    const originals = this.tasks.filter(t => idSet.has(t.id));
    if (originals.length === 0) return [];

    const copies = [];
    originals.forEach(original => {
      const dupData = {
        projectId: original.projectId,
        type: original.type,
        title: `${original.title} (Copy)`,
        description: original.description || '',
        status: 'todo',
        priority: original.priority,
        labels: [...(original.labels || [])],
        checklist: original.checklist ? original.checklist.map(c => ({ id: Utils.generateId('chk_'), text: c.text, completed: false })) : [],
        estimate: original.estimate,
        storyPoints: original.storyPoints
      };
      const copy = this.createTask(dupData);
      if (copy) copies.push(copy);
    });

    Toast.success(`Duplicated ${copies.length} task(s).`);
    return copies;
  },

  /**
   * Duplicates a task according to section 65 of project.md
   * @param {string} taskId 
   * @returns {Object|null}
   */
  duplicateTask(taskId) {
    const original = this.tasks.find(t => t.id === taskId);
    if (!original) return null;

    const dupData = {
      projectId: original.projectId,
      type: original.type,
      title: `${original.title} (Copy)`,
      description: original.description,
      status: 'todo',
      priority: original.priority,
      labels: [...original.labels],
      checklist: original.checklist ? original.checklist.map(c => ({ id: Utils.generateId('chk_'), text: c.text, completed: false })) : [],
      estimate: original.estimate,
      storyPoints: original.storyPoints
    };

    const copy = this.createTask(dupData);
    Toast.success(`Duplicated to ${copy.key}`);
    return copy;
  },

  /**
   * Synchronizes a task's checklist items with its child subtasks
   * Converts unlinked checklist items into child subtasks,
   * imports unlinked child subtasks into checklist, and harmonizes completion states.
   * @param {string} taskId 
   * @returns {{ createdSubtasks: number, createdChecklistItems: number, updatedStates: number }}
   */
  syncTaskChecklistAndSubtasks(taskId) {
    const parent = this.tasks.find(t => t.id === taskId);
    if (!parent) return { createdSubtasks: 0, createdChecklistItems: 0, updatedStates: 0 };

    let createdSubtasks = 0;
    let createdChecklistItems = 0;
    let updatedStates = 0;

    const childSubtasks = this.tasks.filter(t => t.parentId === taskId);
    const checklist = Array.isArray(parent.checklist) ? [...parent.checklist] : [];

    // Helper to normalize strings for comparison
    const norm = (s) => (s || '').trim().toLowerCase();

    // 1. Match checklist items with child subtasks
    checklist.forEach(item => {
      let matchedSubtask = null;
      if (item.subtaskId) {
        matchedSubtask = childSubtasks.find(st => st.id === item.subtaskId);
      }
      if (!matchedSubtask) {
        matchedSubtask = childSubtasks.find(st => norm(st.title) === norm(item.text));
      }

      if (matchedSubtask) {
        item.subtaskId = matchedSubtask.id;

        // Reconcile status: if either is done, sync to done; otherwise todo
        const isDone = item.completed || matchedSubtask.status === 'done';
        if (item.completed !== isDone) {
          item.completed = isDone;
          updatedStates++;
        }
        if ((matchedSubtask.status === 'done') !== isDone) {
          const nextStatus = isDone ? 'done' : 'todo';
          this.updateTask(matchedSubtask.id, { status: nextStatus });
          updatedStates++;
        }
      } else {
        // Create new child subtask for this checklist item
        const newSubtask = this.createTask({
          projectId: parent.projectId,
          parentId: parent.id,
          sprintId: parent.sprintId,
          type: 'subtask',
          title: item.text,
          status: item.completed ? 'done' : 'todo',
          priority: parent.priority || 'medium',
          storyPoints: 1
        });
        item.subtaskId = newSubtask.id;
        childSubtasks.push(newSubtask);
        createdSubtasks++;
      }
    });

    // 2. Check for child subtasks not yet in checklist
    childSubtasks.forEach(st => {
      let matchedItem = checklist.find(c => c.subtaskId === st.id || norm(c.text) === norm(st.title));
      if (!matchedItem) {
        const newItem = {
          id: Utils.generateId('chk_'),
          text: st.title,
          completed: st.status === 'done',
          subtaskId: st.id
        };
        checklist.push(newItem);
        createdChecklistItems++;
      }
    });

    // Update parent task checklist and sync property
    this.updateTask(taskId, {
      checklist: checklist,
      syncChecklistSubtasks: true
    });

    if (typeof Automations !== 'undefined') {
      Automations.updateParentProgress(taskId);
    }

    this.emit('tasks:changed', { action: 'sync', taskId });
    return { createdSubtasks, createdChecklistItems, updatedStates };
  },

  /**
   * Retrieves unified clubbed list of subtasks and checklist items for a task
   * @param {string} taskId 
   * @returns {Array<Object>}
   */
  getClubbedItems(taskId) {
    const parent = this.tasks.find(t => t.id === taskId);
    if (!parent) return [];

    const childSubtasks = this.tasks.filter(t => t.parentId === taskId);
    const checklist = Array.isArray(parent.checklist) ? parent.checklist : [];

    const norm = (s) => (s || '').trim().toLowerCase();
    const clubbed = [];
    const visitedSubtaskIds = new Set();

    // 1. Process checklist items
    checklist.forEach(item => {
      let linkedSubtask = null;
      if (item.subtaskId) {
        linkedSubtask = childSubtasks.find(st => st.id === item.subtaskId);
      }
      if (!linkedSubtask) {
        linkedSubtask = childSubtasks.find(st => !visitedSubtaskIds.has(st.id) && norm(st.title) === norm(item.text));
      }

      if (linkedSubtask) {
        visitedSubtaskIds.add(linkedSubtask.id);
        clubbed.push({
          id: item.id || ('chk_' + linkedSubtask.id),
          subtaskId: linkedSubtask.id,
          key: linkedSubtask.key,
          title: linkedSubtask.title || item.text,
          completed: linkedSubtask.status === 'done' || !!item.completed,
          isSubtask: true,
          status: linkedSubtask.status,
          storyPoints: linkedSubtask.storyPoints !== undefined && linkedSubtask.storyPoints !== null ? linkedSubtask.storyPoints : 1
        });
      } else {
        clubbed.push({
          id: item.id || Utils.generateId('chk_'),
          subtaskId: null,
          key: null,
          title: item.text,
          completed: !!item.completed,
          isSubtask: false,
          status: item.completed ? 'done' : 'todo',
          storyPoints: 0
        });
      }
    });

    // 2. Any child subtasks not matched to checklist
    childSubtasks.forEach(st => {
      if (!visitedSubtaskIds.has(st.id)) {
        visitedSubtaskIds.add(st.id);
        clubbed.push({
          id: 'chk_' + st.id,
          subtaskId: st.id,
          key: st.key,
          title: st.title,
          completed: st.status === 'done',
          isSubtask: true,
          status: st.status,
          storyPoints: st.storyPoints !== undefined && st.storyPoints !== null ? st.storyPoints : 1
        });
      }
    });

    return clubbed;
  },

  /**
   * Toggles whether checklist and subtasks are shown merged or separate
   * @param {string} taskId 
   * @returns {boolean}
   */
  toggleMergeChecklistAndSubtasks(taskId) {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task) return false;
    const nextVal = !task.mergeChecklistAndSubtasks;
    this.updateTask(taskId, { mergeChecklistAndSubtasks: nextVal });
    return nextVal;
  },

  /**
   * Converts all unlinked checklist items into child subtasks
   * @param {string} taskId 
   * @returns {number}
   */
  mergeChecklistToSubtasks(taskId) {
    const parent = this.tasks.find(t => t.id === taskId);
    if (!parent || !Array.isArray(parent.checklist) || parent.checklist.length === 0) return 0;
    const childSubtasks = this.tasks.filter(t => t.parentId === taskId);
    const norm = (s) => (s || '').trim().toLowerCase();
    let count = 0;
    const updatedChecklist = parent.checklist.map(chk => {
      let matched = childSubtasks.find(st => st.id === chk.subtaskId || norm(st.title) === norm(chk.text));
      if (!matched) {
        matched = this.createTask({
          title: chk.text,
          parentId: taskId,
          projectId: parent.projectId,
          sprintId: parent.sprintId,
          type: 'subtask',
          status: chk.completed ? 'done' : 'todo',
          storyPoints: 1
        });
        count++;
      }
      return { ...chk, subtaskId: matched.id };
    });
    this.updateTask(taskId, { checklist: updatedChecklist });
    return count;
  },

  /**
   * Imports all child subtasks into checklist items
   * @param {string} taskId 
   * @returns {number}
   */
  mergeSubtasksToChecklist(taskId) {
    const parent = this.tasks.find(t => t.id === taskId);
    if (!parent) return 0;
    const childSubtasks = this.tasks.filter(t => t.parentId === taskId);
    const checklist = Array.isArray(parent.checklist) ? [...parent.checklist] : [];
    const norm = (s) => (s || '').trim().toLowerCase();
    let count = 0;
    childSubtasks.forEach(st => {
      let matched = checklist.find(chk => chk.subtaskId === st.id || norm(chk.text) === norm(st.title));
      if (!matched) {
        checklist.push({
          id: Utils.generateId('chk_'),
          text: st.title,
          completed: st.status === 'done',
          subtaskId: st.id
        });
        count++;
      }
    });
    this.updateTask(taskId, { checklist });
    return count;
  },

  // -------------------------------------------------------------
  // PROJECT MUTATIONS
  // -------------------------------------------------------------

  createProject(projData) {
    const now = new Date().toISOString();
    const newProj = {
      id: Utils.generateId('proj_'),
      key: (projData.key || 'PRJ').toUpperCase().trim(),
      name: projData.name.trim(),
      description: projData.description || '',
      status: projData.status || 'active',
      color: projData.color || '#0057d2',
      icon: projData.icon || 'fa-folder',
      startDate: projData.startDate || now,
      targetDate: projData.targetDate || null,
      createdAt: now,
      updatedAt: now
    };

    this.projects.push(newProj);
    StorageService.set(StorageService.KEYS.PROJECTS, this.projects);
    this.emit('projects:changed', { action: 'create', project: newProj });
    Toast.success(`Project ${newProj.name} created.`);
    return newProj;
  },

  updateProject(projectId, updates) {
    const idx = this.projects.findIndex(p => p.id === projectId);
    if (idx === -1) return null;

    this.projects[idx] = {
      ...this.projects[idx],
      ...updates,
      updatedAt: new Date().toISOString()
    };

    StorageService.set(StorageService.KEYS.PROJECTS, this.projects);
    this.emit('projects:changed', { action: 'update', project: this.projects[idx] });
    return this.projects[idx];
  },

  deleteProject(projectId) {
    const proj = this.projects.find(p => p.id === projectId);
    if (!proj) return;

    Modal.confirm(
      'Delete Project',
      `Delete project "${proj.name}" and all its tasks? This action cannot be easily undone.`,
      () => {
        this.projects = this.projects.filter(p => p.id !== projectId);
        this.tasks = this.tasks.filter(t => t.projectId !== projectId);
        StorageService.set(StorageService.KEYS.PROJECTS, this.projects);
        StorageService.set(StorageService.KEYS.TASKS, this.tasks);
        if (this.selectedProjectId === projectId) {
          this.selectedProjectId = null;
        }
        this.emit('projects:changed', { action: 'delete', projectId });
        this.emit('tasks:changed', { action: 'bulk_delete' });
        Toast.warning(`Deleted project ${proj.name}`);
      }
    );
  },

  // -------------------------------------------------------------
  // SPRINT MUTATIONS & SCHEDULING
  // -------------------------------------------------------------

  /**
   * Computes accurate start/end timestamps (ms) for a sprint window.
   * Date-only / midnight UTC end dates extend through the end of that local calendar day (23:59:59)
   * unless an explicit HH:MM:SS custom time was set on the sprint.
   */
  getSprintWindowMs(sprint) {
    if (!sprint) return { startMs: 0, endMs: 0 };
    const startRaw = sprint.startDate ? String(sprint.startDate) : '';
    const endRaw = sprint.endDate ? String(sprint.endDate) : '';

    let startMs = startRaw ? new Date(startRaw).getTime() : Date.now();
    if (!sprint.hasCustomTime && (/^\d{4}-\d{2}-\d{2}$/.test(startRaw) || /T00:00:00(\.000)?Z$/.test(startRaw))) {
      const [y, m, d] = startRaw.slice(0, 10).split('-').map(Number);
      startMs = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
    }

    let endMs = endRaw ? new Date(endRaw).getTime() : startMs + 14 * 86400000;
    if (!sprint.hasCustomTime && (/^\d{4}-\d{2}-\d{2}$/.test(endRaw) || /T00:00:00(\.000)?Z$/.test(endRaw))) {
      const [y, m, d] = endRaw.slice(0, 10).split('-').map(Number);
      endMs = new Date(y, m - 1, d, 23, 59, 59, 0).getTime();
    }

    return { startMs, endMs };
  },

  // -------------------------------------------------------------
  // SPRINT BUFFER (GRACE) PERIOD
  // When a sprint completes, its unfinished tasks roll over as usual but enter a
  // 2-day buffer. During the buffer the old sprint shows an orange warning instead
  // of a red cross. Finishing the task inside the buffer keeps the warning mark
  // permanently; missing the buffer turns it into the red cross.
  // -------------------------------------------------------------
  SPRINT_BUFFER_MS: 2 * 24 * 60 * 60 * 1000,

  /** Buffer window { startMs, endMs } for a completed sprint, or null. */
  getSprintBufferWindow(sprint) {
    if (!sprint || sprint.status !== 'completed') return null;
    let startMs = sprint.completedAt ? new Date(sprint.completedAt).getTime() : NaN;
    if (isNaN(startMs)) startMs = this.getSprintWindowMs(sprint).endMs;
    if (!startMs || isNaN(startMs)) return null;
    return { startMs, endMs: startMs + this.SPRINT_BUFFER_MS };
  },

  isSprintInBuffer(sprint, nowMs = Date.now()) {
    const win = this.getSprintBufferWindow(sprint);
    return Boolean(win && nowMs < win.endMs);
  },

  /** True when the task was left unfinished at the end of the given sprint. */
  wasTaskIncompleteInSprint(task, sprint) {
    if (!task || !sprint) return false;
    if (Array.isArray(task.failedSprintIds) && task.failedSprintIds.includes(sprint.id)) return true;
    const snap = sprint.completionSnapshot;
    return Boolean(snap && Array.isArray(snap.incompleteTaskIds) && snap.incompleteTaskIds.includes(task.id));
  },

  /**
   * Outcome of a task relative to a completed sprint it missed:
   * - 'buffer' : still pending and inside the 2-day buffer (orange warning)
   * - 'late'   : completed inside the buffer (permanent orange warning mark)
   * - 'failed' : buffer elapsed without completion (red cross)
   */
  getTaskSprintOutcome(task, sprint, nowMs = Date.now()) {
    const win = this.getSprintBufferWindow(sprint);
    if (!win) return 'failed';
    if (task.status === 'done') {
      const doneMs = task.completedAt ? new Date(task.completedAt).getTime() : NaN;
      return !isNaN(doneMs) && doneMs <= win.endMs ? 'late' : 'failed';
    }
    if (task.status === 'cancelled') return 'failed';
    return nowMs < win.endMs ? 'buffer' : 'failed';
  },

  /** Resolves the destination sprint for a buffered task once its 2-day buffer ends. */
  resolveBufferTargetSprintId(task, sprint) {
    const candidateIds = [
      task && task.bufferTargetSprintId,
      sprint && sprint.completionSnapshot && sprint.completionSnapshot.movedToSprintId
    ].filter(Boolean);
    for (const id of candidateIds) {
      const sp = (this.sprints || []).find(s => s.id === id && s.status !== 'completed');
      if (sp) return sp.id;
    }
    const active = (this.sprints || []).find(s => s.status === 'active');
    if (active) return active.id;
    const next = this.getNextScheduledSprint(sprint ? sprint.id : null);
    return next ? next.id : null;
  },

  /**
   * Pending tasks currently inside a sprint buffer period.
   * @returns {Array<{ task, sprint, endsAtMs, remainingMs }>} soonest-expiring first
   */
  getBufferTasks(tasks = this.tasks, nowMs = Date.now()) {
    const bufferSprints = (this.sprints || []).filter(s => this.isSprintInBuffer(s, nowMs));
    if (bufferSprints.length === 0) return [];
    const byTask = new Map();
    (tasks || []).forEach(task => {
      if (task.status === 'done' || task.status === 'cancelled') return;
      bufferSprints.forEach(sprint => {
        const inThisBuffer = task.bufferSprintId === sprint.id || this.wasTaskIncompleteInSprint(task, sprint);
        if (!inThisBuffer) return;
        const endsAtMs = this.getSprintBufferWindow(sprint).endMs;
        const prev = byTask.get(task.id);
        // Keep the most recent missed sprint per task
        if (!prev || endsAtMs > prev.endsAtMs) {
          byTask.set(task.id, { task, sprint, endsAtMs, remainingMs: Math.max(0, endsAtMs - nowMs) });
        }
      });
    });
    return [...byTask.values()].sort((a, b) => a.endsAtMs - b.endsAtMs);
  },

  /** "1d 4h left", "3h 20m left", "12m left" */
  formatBufferRemaining(ms) {
    const totalMins = Math.max(0, Math.ceil(ms / 60000));
    const d = Math.floor(totalMins / 1440);
    const h = Math.floor((totalMins % 1440) / 60);
    const m = totalMins % 60;
    if (d > 0) return `${d}d ${h}h left`;
    if (h > 0) return `${h}h ${m}m left`;
    return `${m}m left`;
  },

  /**
   * Finds the next chronologically scheduled ('planned') sprint after the given sprint.
   */
  getNextScheduledSprint(currentSprintId = null) {
    const current = currentSprintId ? this.sprints.find(s => s.id === currentSprintId) : null;
    const planned = this.sprints
      .filter(s => s.status === 'planned' && s.id !== currentSprintId)
      .sort((a, b) => this.getSprintWindowMs(a).startMs - this.getSprintWindowMs(b).startMs);

    if (planned.length === 0) return null;

    if (current && current.projectId) {
      const scopedMatch = planned.find(s => !s.projectId || s.projectId === current.projectId);
      if (scopedMatch) return scopedMatch;
    }

    return planned[0];
  },

  createSprint(sprintData) {
    const newSprint = {
      id: Utils.generateId('sprint_'),
      // A null projectId represents a shared sprint across all projects.
      projectId: sprintData.projectId === null ? null : (sprintData.projectId || this.selectedProjectId || (this.projects[0] ? this.projects[0].id : 'proj_web')),
      name: sprintData.name.trim(),
      goal: sprintData.goal ? sprintData.goal.trim() : '',
      startDate: sprintData.startDate || new Date().toISOString(),
      endDate: sprintData.endDate || new Date().toISOString(),
      status: sprintData.status || 'planned',
      autoSchedule: sprintData.autoSchedule !== false,
      intervalDays: Number(sprintData.intervalDays) || null
    };

    this.sprints.push(newSprint);
    StorageService.set(StorageService.KEYS.SPRINTS, this.sprints);
    this.emit('sprints:changed', { action: 'create', sprint: newSprint });
    Toast.success(`Created sprint "${newSprint.name}"`);

    if (typeof Automations !== 'undefined' && Automations.checkSprintSchedule) {
      setTimeout(() => Automations.checkSprintSchedule(), 50);
    }

    return newSprint;
  },

  /**
   * Batch creates multiple stacked sprints at a constant time interval.
   * @param {Array<Object>} sprintSpecs
   * @returns {Array<Object>}
   */
  createSprintStack(sprintSpecs) {
    if (!Array.isArray(sprintSpecs) || sprintSpecs.length === 0) return [];

    const created = [];
    sprintSpecs.forEach(spec => {
      if (!spec || !spec.name || !spec.name.trim()) return;
      const newSprint = {
        id: Utils.generateId('sprint_'),
        projectId: spec.projectId === null ? null : (spec.projectId || this.selectedProjectId || (this.projects[0] ? this.projects[0].id : 'proj_web')),
        name: spec.name.trim(),
        goal: spec.goal ? spec.goal.trim() : '',
        startDate: spec.startDate || new Date().toISOString(),
        endDate: spec.endDate || new Date().toISOString(),
        status: spec.status || 'planned',
        autoSchedule: spec.autoSchedule !== false,
        intervalDays: Number(spec.intervalDays) || 14
      };
      this.sprints.push(newSprint);
      created.push(newSprint);
    });

    if (created.length > 0) {
      StorageService.set(StorageService.KEYS.SPRINTS, this.sprints);
      this.emit('sprints:changed', { action: 'stack_create', sprints: created });
      const countLabel = created.length === 1 ? 'sprint' : 'sprints';
      const firstStart = Utils.formatDate(created[0].startDate);
      const lastEnd = Utils.formatDate(created[created.length - 1].endDate);
      const rangeNote = firstStart && lastEnd ? ` (${firstStart} – ${lastEnd})` : '';
      Toast.success(`Created ${created.length} ${countLabel}${rangeNote}!`);

      if (typeof Automations !== 'undefined' && Automations.checkSprintSchedule) {
        setTimeout(() => Automations.checkSprintSchedule(), 60);
      }
    }

    return created;
  },

  updateSprint(sprintId, updates) {
    const idx = this.sprints.findIndex(s => s.id === sprintId);
    if (idx === -1) return null;

    this.sprints[idx] = {
      ...this.sprints[idx],
      ...updates
    };

    StorageService.set(StorageService.KEYS.SPRINTS, this.sprints);
    this.emit('sprints:changed', { action: 'update', sprint: this.sprints[idx] });

    if (typeof Automations !== 'undefined' && Automations.checkSprintSchedule) {
      setTimeout(() => Automations.checkSprintSchedule(), 50);
    }

    return this.sprints[idx];
  },

  deleteSprint(sprintId, returnTasksToBacklog = true, askConfirm = true) {
    const sprint = this.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    const performDelete = () => {
      this.sprints = this.sprints.filter(s => s.id !== sprintId);
      StorageService.set(StorageService.KEYS.SPRINTS, this.sprints);

      if (returnTasksToBacklog) {
        let count = 0;
        this.tasks.forEach(t => {
          let changed = false;
          if (t.sprintId === sprintId) {
            t.sprintId = null;
            changed = true;
          }
          if (t.bufferSprintId === sprintId) {
            t.bufferSprintId = null;
            t.bufferTargetSprintId = null;
            t.bufferEndsAt = null;
            changed = true;
          }
          if (t.bufferTargetSprintId === sprintId) {
            t.bufferTargetSprintId = null;
            changed = true;
          }
          if (t.completedInSprintId === sprintId) {
            t.completedInSprintId = null;
            changed = true;
          }
          if (Array.isArray(t.failedSprintIds) && t.failedSprintIds.includes(sprintId)) {
            t.failedSprintIds = t.failedSprintIds.filter(id => id !== sprintId);
            changed = true;
          }
          if (changed) count++;
        });
        if (count > 0) {
          StorageService.set(StorageService.KEYS.TASKS, this.tasks);
          this.emit('tasks:changed', { action: 'bulk_update' });
        }
      } else {
        // Still clear stale sprint pointers so tasks from a deleted sprint never become unassignable
        let cleaned = 0;
        this.tasks.forEach(t => {
          let changed = false;
          if (t.sprintId === sprintId) {
            t.sprintId = null;
            changed = true;
          }
          if (t.bufferSprintId === sprintId) {
            t.bufferSprintId = null;
            t.bufferTargetSprintId = null;
            t.bufferEndsAt = null;
            changed = true;
          }
          if (t.bufferTargetSprintId === sprintId) {
            t.bufferTargetSprintId = null;
            changed = true;
          }
          if (t.completedInSprintId === sprintId) {
            t.completedInSprintId = null;
            changed = true;
          }
          if (Array.isArray(t.failedSprintIds) && t.failedSprintIds.includes(sprintId)) {
            t.failedSprintIds = t.failedSprintIds.filter(id => id !== sprintId);
            changed = true;
          }
          if (changed) cleaned++;
        });
        if (cleaned > 0) {
          StorageService.set(StorageService.KEYS.TASKS, this.tasks);
          this.emit('tasks:changed', { action: 'bulk_update' });
        }
      }

      this.emit('sprints:changed', { action: 'delete', sprintId });
      Toast.info(`Deleted sprint "${sprint.name}"`);
    };

    if (askConfirm) {
      Modal.confirm(
        'Delete Sprint',
        `Are you sure you want to delete sprint "${sprint.name}"? Tasks in this sprint will return to the backlog pool.`,
        performDelete
      );
    } else {
      performDelete();
    }
  },

  startSprint(sprintId, options = {}) {
    const sprint = this.sprints.find(s => s.id === sprintId);
    if (!sprint) return false;

    // Check if another sprint is currently active
    const active = this.sprints.find(s => s.status === 'active' && s.id !== sprintId);
    if (active) {
      if (!options.silent) {
        Toast.warning(`Another sprint ("${active.name}") is currently active. Complete it first.`);
      }
      return false;
    }

    sprint.status = 'active';
    sprint.startedAt = new Date().toISOString();
    StorageService.set(StorageService.KEYS.SPRINTS, this.sprints);
    this.emit('sprints:changed', { action: 'start', sprint });
    if (options.reason === 'auto_schedule') {
      Toast.info(`Auto-Pilot opened sprint "${sprint.name}" on schedule!`);
    } else if (!options.silent) {
      Toast.success(`Started sprint "${sprint.name}"!`);
    }
    return true;
  },

  completeSprint(sprintId, moveToNextSprintId = undefined, options = {}) {
    const sprint = this.sprints.find(s => s.id === sprintId);
    if (!sprint) return;

    // Automatically resolve next scheduled sprint if not explicitly passed
    let resolvedNextId = moveToNextSprintId;
    if (resolvedNextId === undefined) {
      const nextScheduled = this.getNextScheduledSprint(sprintId);
      resolvedNextId = nextScheduled ? nextScheduled.id : null;
    }

    const now = new Date().toISOString();
    const sprintTasks = this.tasks.filter(t => t.sprintId === sprintId);
    const completed = sprintTasks.filter(t => t.status === 'done');
    const incomplete = sprintTasks.filter(t => t.status !== 'done');

    sprint.status = 'completed';
    sprint.completedAt = now;
    sprint.bufferExpiredHandled = false;
    sprint.completionSnapshot = {
      completedAt: now,
      committedTaskIds: sprintTasks.map(t => t.id),
      completedTaskIds: completed.map(t => t.id),
      incompleteTaskIds: incomplete.map(t => t.id),
      movedToSprintId: resolvedNextId || null,
      committedCount: sprintTasks.length,
      completedCount: completed.length,
      incompleteCount: incomplete.length,
      committedPoints: sprintTasks.reduce((sum, t) => sum + (Number(t.storyPoints) || 0), 0),
      completedPoints: completed.reduce((sum, t) => sum + (Number(t.storyPoints) || 0), 0),
      incompletePoints: incomplete.reduce((sum, t) => sum + (Number(t.storyPoints) || 0), 0),
      totalTrackedTime: sprintTasks.reduce((sum, t) => sum + (Number(t.trackedTime) || 0), 0),
      totalEstimate: sprintTasks.reduce((sum, t) => sum + (Number(t.estimate) || 0), 0)
    };

    // Stamp completed tasks with this sprint ID
    completed.forEach(t => {
      t.completedInSprintId = sprintId;
      if (Array.isArray(t.failedSprintIds)) {
        t.failedSprintIds = t.failedSprintIds.filter(id => id !== sprintId);
      }
    });

    // Hold incomplete tasks in the 2-day buffer (they move to the next sprint once the buffer expires)
    const bufferEndsAt = new Date(Date.now() + this.SPRINT_BUFFER_MS).toISOString();
    incomplete.forEach(t => {
      const existingFailed = Array.isArray(t.failedSprintIds) ? [...t.failedSprintIds] : [];
      if (!existingFailed.includes(sprintId)) {
        existingFailed.push(sprintId);
      }
      t.failedSprintIds = existingFailed;
      t.sprintId = null;
      t.bufferSprintId = sprintId;
      t.bufferTargetSprintId = resolvedNextId || null;
      t.bufferEndsAt = bufferEndsAt;
    });

    // Auto-activate the next sprint if requested or if its start window has arrived
    let autoStartedNext = null;
    if (resolvedNextId && options.autoActivateNext !== false) {
      const nextSprintObj = this.sprints.find(s => s.id === resolvedNextId);
      const anyOtherActive = this.sprints.some(s => s.status === 'active' && s.id !== sprintId);
      if (nextSprintObj && nextSprintObj.status === 'planned' && !anyOtherActive) {
        const { startMs } = this.getSprintWindowMs(nextSprintObj);
        if (options.forceActivateNext || startMs <= Date.now()) {
          nextSprintObj.status = 'active';
          nextSprintObj.startedAt = now;
          autoStartedNext = nextSprintObj;
        }
      }
    }

    StorageService.set(StorageService.KEYS.SPRINTS, this.sprints);
    StorageService.set(StorageService.KEYS.TASKS, this.tasks);
    this.emit('sprints:changed', { action: 'complete', sprint, nextSprintId: resolvedNextId });
    this.emit('tasks:changed', { action: 'bulk_update' });

    const targetSprint = resolvedNextId ? this.sprints.find(s => s.id === resolvedNextId) : null;
    if (incomplete.length > 0 && targetSprint) {
      Toast.success(`Completed "${sprint.name}" · ${incomplete.length} pending item(s) placed in 2-day Buffer (moves to "${targetSprint.name}" after buffer)${autoStartedNext ? ' · Next sprint active' : ''}!`);
    } else if (incomplete.length > 0) {
      Toast.success(`Completed "${sprint.name}" · ${incomplete.length} pending item(s) placed in 2-day Buffer!`);
    } else {
      Toast.success(`Completed sprint "${sprint.name}"!`);
    }
  },

  reopenSprint(sprintId) {
    const sprint = this.sprints.find(s => s.id === sprintId);
    if (!sprint) return false;

    sprint.status = 'planned';
    StorageService.set(StorageService.KEYS.SPRINTS, this.sprints);
    this.emit('sprints:changed', { action: 'reopen', sprint });
    Toast.info(`Reopened sprint "${sprint.name}" as a planned sprint.`);
    return true;
  },

  // -------------------------------------------------------------
  // COMMENTS & ACTIVITY LOG
  // -------------------------------------------------------------

  addComment(taskId, text) {
    if (!text || !text.trim()) return null;
    const newComment = {
      id: Utils.generateId('comm_'),
      taskId,
      text: text.trim(),
      authorName: 'Surya Tej',
      authorInitials: 'ST',
      createdAt: new Date().toISOString()
    };
    this.comments.push(newComment);
    StorageService.set(StorageService.KEYS.COMMENTS, this.comments);
    this.addActivityLog(taskId, 'comment_added', 'Added a comment to discussion');
    this.emit('comments:changed', { taskId });
    return newComment;
  },

  deleteComment(commentId) {
    const comm = this.comments.find(c => c.id === commentId);
    if (!comm) return;
    this.comments = this.comments.filter(c => c.id !== commentId);
    StorageService.set(StorageService.KEYS.COMMENTS, this.comments);
    this.addActivityLog(comm.taskId, 'comment_deleted', 'Deleted a comment');
    this.emit('comments:changed', { taskId: comm.taskId });
  },

  addActivityLog(taskId, action, details) {
    const entry = {
      id: Utils.generateId('act_'),
      taskId,
      action,
      details,
      timestamp: new Date().toISOString()
    };
    this.activity.unshift(entry);
    if (this.activity.length > 500) this.activity.pop();
    StorageService.set(StorageService.KEYS.ACTIVITY, this.activity);
    this.emit('activity:changed', { taskId });
  }
};
