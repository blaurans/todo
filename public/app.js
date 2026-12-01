const byId = (id) => document.getElementById(id);

const elements = {
  root: document.documentElement,
  skipLink: byId("skip-link"),
  appShell: byId("app-shell"),
  authLoading: byId("auth-loading"),
  authGate: byId("auth-gate"),
  authError: byId("auth-error"),
  googleLogin: byId("google-login"),
  sidebarUser: byId("sidebar-user"),
  userAvatar: byId("user-avatar"),
  userName: byId("user-name"),
  userEmail: byId("user-email"),
  logoutButton: byId("logout-button"),
  themeToggle: byId("theme-toggle"),
  listCount: byId("list-count"),
  newListButton: byId("new-list-button"),
  listsLoading: byId("lists-loading"),
  listsEmpty: byId("lists-empty"),
  listsError: byId("lists-error"),
  listsErrorMessage: byId("lists-error-message"),
  listsRetry: byId("lists-retry"),
  listsNav: byId("lists-nav"),
  listItems: byId("list-items"),
  listEyebrow: byId("list-eyebrow"),
  listTitle: byId("list-title"),
  listSummary: byId("list-summary"),
  listActions: byId("list-actions"),
  renameListButton: byId("rename-list-button"),
  deleteListButton: byId("delete-list-button"),
  progressGroup: byId("progress-group"),
  progress: byId("list-progress"),
  progressLabel: byId("progress-label"),
  taskComposer: byId("task-composer"),
  taskForm: byId("task-form"),
  taskTitle: byId("task-title"),
  taskTitleHint: byId("task-title-hint"),
  taskFormError: byId("task-form-error"),
  addTaskButton: byId("add-task-button"),
  tasksCount: byId("tasks-count"),
  contentState: byId("content-state"),
  stateLoading: byId("state-loading"),
  stateError: byId("state-error"),
  stateErrorMessage: byId("state-error-message"),
  stateEmpty: byId("state-empty"),
  stateNoList: byId("state-no-list"),
  stateNewList: byId("state-new-list"),
  contentRetry: byId("content-retry"),
  taskList: byId("task-list"),
  taskItemTemplate: byId("task-item-template"),
  toastRegion: byId("toast-region"),
  toastTemplate: byId("toast-template"),
  listDialog: byId("list-dialog"),
  listDialogTitle: byId("list-dialog-title"),
  listForm: byId("list-form"),
  listName: byId("list-name"),
  listNameError: byId("list-name-error"),
  listSubmit: byId("list-submit"),
  taskDialog: byId("task-dialog"),
  taskEditForm: byId("task-edit-form"),
  taskEditTitle: byId("task-edit-title"),
  taskEditError: byId("task-edit-error"),
  taskEditSubmit: byId("task-edit-submit"),
  deleteDialog: byId("delete-dialog"),
  deleteDialogTitle: byId("delete-dialog-title"),
  deleteMessage: byId("delete-message"),
  deleteError: byId("delete-error"),
  deleteClose: byId("delete-close"),
  deleteCancel: byId("delete-cancel"),
  deleteConfirm: byId("delete-confirm"),
};

const state = {
  user: null,
  lists: [],
  selectedListId: null,
  tasks: [],
  listsStatus: "loading",
  tasksStatus: "idle",
  listsError: "",
  tasksError: "",
  isAddingTask: false,
  pendingTaskIds: new Set(),
};

let listsController = null;
let tasksController = null;
let listDialogContext = null;
let taskDialogContext = null;
let deleteDialogContext = null;
let initialAuthMessage = "";

class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request(path, { method = "GET", body, signal } = {}) {
  const headers = new Headers({ Accept: "application/json" });

  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
  }

  let response;

  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") {
      throw error;
    }

    throw new ApiError("Impossible de contacter le serveur. Vérifiez votre connexion et réessayez.");
  }

  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event("todo:unauthorized"));
    }

    let message = getHttpErrorMessage(response.status);

    try {
      const payload = await response.json();
      const apiMessage = payload?.error?.message;

      if (typeof apiMessage === "string" && apiMessage.trim()) {
        message = apiMessage;
      }
    } catch {
      // The HTTP fallback remains useful when the response is not JSON.
    }

    throw new ApiError(message, response.status);
  }

  if (response.status === 204) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    throw new ApiError("Le serveur a renvoyé une réponse invalide.");
  }
}

function getHttpErrorMessage(status) {
  switch (status) {
    case 400:
      return "La requête est invalide.";
    case 404:
      return "Cette ressource est introuvable.";
    case 409:
      return "Cette opération est en conflit avec l’état actuel.";
    case 500:
      return "Le serveur a rencontré une erreur. Réessayez plus tard.";
    default:
      return "Une erreur est survenue. Réessayez plus tard.";
  }
}

function getErrorMessage(error) {
  return error instanceof ApiError ? error.message : "Une erreur inattendue est survenue. Réessayez.";
}

function getInitials(value) {
  const parts = String(value ?? "").trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return "?";
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }

  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function showLogin(message = "") {
  listsController?.abort();
  tasksController?.abort();

  state.user = null;
  state.lists = [];
  state.selectedListId = null;
  state.tasks = [];
  state.listsStatus = "loading";
  state.tasksStatus = "idle";
  state.listsError = "";
  state.tasksError = "";
  state.pendingTaskIds.clear();

  elements.appShell.hidden = true;
  elements.skipLink.hidden = true;
  elements.authLoading.hidden = true;
  elements.authGate.hidden = false;
  elements.sidebarUser.hidden = true;
  elements.authError.textContent = message;
  elements.authError.hidden = !message;

  elements.listItems.replaceChildren();
  elements.taskList.replaceChildren();
  elements.listCount.textContent = "";
  elements.tasksCount.textContent = "";
}

function showApp(user) {
  state.user = user;
  elements.authLoading.hidden = true;
  elements.authGate.hidden = true;
  elements.appShell.hidden = false;
  elements.skipLink.hidden = false;
  elements.sidebarUser.hidden = false;
  elements.userName.textContent = user.name || user.email;
  elements.userEmail.textContent = user.email;
  elements.userEmail.title = user.email;
  elements.userAvatar.textContent = getInitials(user.name || user.email);
  elements.authError.textContent = "";
  elements.authError.hidden = true;
}

function readAuthRedirect() {
  const params = new URLSearchParams(window.location.search);
  const result = params.get("auth");

  if (!result) {
    return;
  }

  const messages = {
    denied: "La connexion a été annulée.",
    invalid: "La connexion a échoué. Réessayez.",
    expired: "La session de connexion a expiré. Réessayez.",
    forbidden: "Ce compte Google n'est pas autorisé à accéder à cette application.",
    error: "La connexion Google a échoué. Réessayez.",
  };

  initialAuthMessage = messages[result] ?? "";
  params.delete("auth");
  const query = params.toString();
  history.replaceState(
    null,
    "",
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
  );
}

async function checkSession() {
  try {
    const response = await fetch("/api/auth/me", { headers: { Accept: "application/json" } });

    if (response.status === 401) {
      showLogin(initialAuthMessage);
      return;
    }
    if (!response.ok) {
      throw new Error("Session indisponible");
    }

    const payload = await response.json();
    if (!payload?.user) {
      throw new Error("Réponse de session invalide");
    }

    showApp(payload.user);
    await loadLists();
  } catch {
    showLogin(initialAuthMessage || "Impossible de vérifier votre session. Réessayez.");
  }
}

async function logout() {
  if (elements.logoutButton.disabled) {
    return;
  }

  elements.logoutButton.disabled = true;

  try {
    await fetch("/api/auth/logout", { method: "POST", headers: { Accept: "application/json" } });
  } catch {
    // On ferme quand même la session locale si le serveur est injoignable.
  } finally {
    elements.logoutButton.disabled = false;
  }

  showLogin();
  history.replaceState(null, "", window.location.pathname);
  elements.googleLogin.focus();
}

function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0;
}

function normalizeList(list) {
  if (!list || list.id == null || typeof list.name !== "string") {
    throw new ApiError("Le serveur a renvoyé une liste invalide.");
  }

  const taskCount = toCount(list.taskCount);
  const openCount = Math.min(taskCount, toCount(list.openCount));

  return {
    ...list,
    id: String(list.id),
    taskCount,
    openCount,
  };
}

function normalizeTask(task) {
  if (!task || task.id == null || task.listId == null || typeof task.title !== "string") {
    throw new ApiError("Le serveur a renvoyé une tâche invalide.");
  }

  return {
    ...task,
    id: String(task.id),
    listId: String(task.listId),
    completed: Boolean(task.completed),
  };
}

function parseLists(payload) {
  if (!payload || !Array.isArray(payload.lists)) {
    throw new ApiError("Le serveur a renvoyé des listes invalides.");
  }

  return payload.lists.map(normalizeList);
}

function parseTasks(payload) {
  if (!payload || !Array.isArray(payload.tasks)) {
    throw new ApiError("Le serveur a renvoyé des tâches invalides.");
  }

  return payload.tasks.map(normalizeTask);
}

function parseList(payload) {
  if (!payload?.list) {
    throw new ApiError("Le serveur a renvoyé une liste invalide.");
  }

  return normalizeList(payload.list);
}

function parseTask(payload) {
  if (!payload?.task) {
    throw new ApiError("Le serveur a renvoyé une tâche invalide.");
  }

  return normalizeTask(payload.task);
}

function pluralize(count, singular, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function getSelectedList() {
  return state.lists.find((list) => list.id === state.selectedListId) ?? null;
}

function getTask(taskId) {
  return state.tasks.find((task) => task.id === taskId) ?? null;
}

function updateListCounts(listId, previousTask, nextTask) {
  const list = state.lists.find((item) => item.id === listId);

  if (!list) {
    return;
  }

  if (!previousTask && nextTask) {
    list.taskCount += 1;
    list.openCount += nextTask.completed ? 0 : 1;
  } else if (previousTask && !nextTask) {
    list.taskCount = Math.max(0, list.taskCount - 1);
    list.openCount = Math.max(0, list.openCount - (previousTask.completed ? 0 : 1));
  } else if (previousTask && nextTask) {
    list.openCount += (nextTask.completed ? 0 : 1) - (previousTask.completed ? 0 : 1);
  }

  list.openCount = Math.min(list.taskCount, Math.max(0, list.openCount));
}

function renderSidebar(focusListId = null) {
  const isLoading = state.listsStatus === "loading";
  const isError = state.listsStatus === "error";
  const isReady = state.listsStatus === "ready";

  elements.listsLoading.hidden = !isLoading;
  elements.listsError.hidden = !isError;
  elements.listsEmpty.hidden = !isReady || state.lists.length > 0;
  elements.listsNav.hidden = !isReady || state.lists.length === 0;
  elements.newListButton.disabled = !isReady;

  if (isLoading) {
    elements.listItems.replaceChildren();
    elements.listCount.textContent = "";
    return;
  }

  if (isError) {
    elements.listItems.replaceChildren();
    elements.listCount.textContent = "";
    elements.listsErrorMessage.textContent = state.listsError;
    return;
  }

  elements.listCount.textContent = `${state.lists.length} ${pluralize(state.lists.length, "liste")}`;

  const fragment = document.createDocumentFragment();

  for (const list of state.lists) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const name = document.createElement("span");
    const count = document.createElement("span");

    button.type = "button";
    button.className = "list-item";
    button.dataset.listId = list.id;

    if (list.id === state.selectedListId) {
      button.setAttribute("aria-current", "page");
    }

    name.className = "list-item__name";
    name.textContent = list.name;
    name.title = list.name;

    count.className = "list-item__count";
    count.textContent = String(list.openCount);
    count.setAttribute("aria-label", `${list.openCount} ${pluralize(list.openCount, "tâche restante", "tâches restantes")}`);

    button.append(name, count);
    item.append(button);
    fragment.append(item);
  }

  elements.listItems.replaceChildren(fragment);

  if (focusListId) {
    focusListButton(focusListId);
  }
}

function renderWorkspaceHeader() {
  const list = getSelectedList();
  const hasSelectedList = state.listsStatus === "ready" && Boolean(list);

  elements.listActions.hidden = !hasSelectedList;
  elements.progressGroup.hidden = !hasSelectedList;
  elements.taskComposer.hidden = !hasSelectedList || state.tasksStatus !== "ready";

  if (state.listsStatus === "loading") {
    elements.listEyebrow.textContent = "Votre espace";
    elements.listTitle.textContent = "Mes tâches";
    elements.listSummary.textContent = "Chargement de vos listes…";
    return;
  }

  if (state.listsStatus === "error") {
    elements.listEyebrow.textContent = "Votre espace";
    elements.listTitle.textContent = "Mes tâches";
    elements.listSummary.textContent = "Vos listes ne sont pas disponibles pour le moment.";
    return;
  }

  if (!list) {
    elements.listEyebrow.textContent = "Votre espace";
    elements.listTitle.textContent = "Mes tâches";
    elements.listSummary.textContent = "Créez une liste pour commencer à organiser vos tâches.";
    return;
  }

  const completedCount = Math.max(0, list.taskCount - list.openCount);
  const progress = list.taskCount === 0 ? 0 : Math.round((completedCount / list.taskCount) * 100);

  elements.listEyebrow.textContent = "Liste";
  elements.listTitle.textContent = list.name;
  elements.listSummary.textContent = list.taskCount === 0
    ? "Aucune tâche pour le moment."
    : list.openCount === 0
      ? "Toutes les tâches sont terminées."
      : `${list.openCount} ${pluralize(list.openCount, "tâche à faire", "tâches à faire")} sur ${list.taskCount}.`;
  elements.renameListButton.setAttribute("aria-label", `Renommer la liste « ${list.name} »`);
  elements.deleteListButton.setAttribute("aria-label", `Supprimer la liste « ${list.name} »`);
  elements.progress.value = String(progress);
  elements.progress.textContent = `${progress} %`;
  elements.progress.setAttribute("aria-valuetext", `${progress} pour cent terminé`);
  elements.progressLabel.textContent = `${progress} % terminé`;
}

function renderTaskList() {
  const fragment = document.createDocumentFragment();

  for (const task of state.tasks) {
    const itemFragment = elements.taskItemTemplate.content.cloneNode(true);
    const item = itemFragment.querySelector(".task-item");
    const checkbox = itemFragment.querySelector(".task-checkbox__input");
    const title = itemFragment.querySelector(".task-item__title");
    const status = itemFragment.querySelector(".task-item__status");
    const editButton = itemFragment.querySelector('[data-task-action="edit"]');
    const deleteButton = itemFragment.querySelector('[data-task-action="delete"]');
    const pending = itemFragment.querySelector(".task-item__pending");
    const isPending = state.pendingTaskIds.has(task.id);
    const controls = [checkbox, editButton, deleteButton];

    item.dataset.taskId = task.id;
    item.classList.toggle("task-item--completed", task.completed);
    item.classList.toggle("is-busy", isPending);
    item.setAttribute("aria-busy", String(isPending));

    checkbox.dataset.taskId = task.id;
    checkbox.checked = task.completed;
    checkbox.setAttribute("aria-label", task.completed
      ? `Marquer « ${task.title} » comme non terminée`
      : `Marquer « ${task.title} » comme terminée`);

    title.textContent = task.title;
    status.textContent = task.completed ? "Terminée" : "";

    editButton.dataset.taskId = task.id;
    editButton.setAttribute("aria-label", `Modifier « ${task.title} »`);
    editButton.title = `Modifier « ${task.title} »`;

    deleteButton.dataset.taskId = task.id;
    deleteButton.setAttribute("aria-label", `Supprimer « ${task.title} »`);
    deleteButton.title = `Supprimer « ${task.title} »`;

    pending.hidden = !isPending;

    for (const control of controls) {
      control.setAttribute("aria-disabled", String(isPending));
    }

    fragment.append(itemFragment);
  }

  elements.taskList.replaceChildren(fragment);
}

function renderTaskArea() {
  const panels = [
    elements.stateLoading,
    elements.stateError,
    elements.stateEmpty,
    elements.stateNoList,
  ];

  for (const panel of panels) {
    panel.hidden = true;
  }

  elements.taskList.hidden = true;
  elements.taskList.replaceChildren();
  elements.tasksCount.textContent = "";

  if (state.listsStatus === "loading") {
    elements.contentState.hidden = false;
    elements.stateLoading.hidden = false;
    return;
  }

  if (state.listsStatus === "error") {
    elements.contentState.hidden = false;
    elements.stateError.hidden = false;
    elements.stateErrorMessage.textContent = state.listsError;
    elements.contentRetry.dataset.retry = "lists";
    return;
  }

  if (!state.selectedListId) {
    elements.contentState.hidden = false;
    elements.stateNoList.hidden = false;
    return;
  }

  if (state.tasksStatus === "loading" || state.tasksStatus === "idle") {
    elements.contentState.hidden = false;
    elements.stateLoading.hidden = false;
    return;
  }

  if (state.tasksStatus === "error") {
    elements.contentState.hidden = false;
    elements.stateError.hidden = false;
    elements.stateErrorMessage.textContent = state.tasksError;
    elements.contentRetry.dataset.retry = "tasks";
    return;
  }

  elements.tasksCount.textContent = `${state.tasks.length} ${pluralize(state.tasks.length, "tâche")}`;

  if (state.tasks.length === 0) {
    elements.contentState.hidden = false;
    elements.stateEmpty.hidden = false;
    return;
  }

  renderTaskList();
  elements.contentState.hidden = true;
  elements.taskList.hidden = false;
}

function renderWorkspace() {
  renderWorkspaceHeader();
  renderTaskArea();
}

function focusListButton(listId) {
  const button = Array.from(elements.listItems.querySelectorAll(".list-item"))
    .find((item) => item.dataset.listId === listId);

  button?.focus();
}

function focusTaskControl(taskId, action) {
  const control = Array.from(elements.taskList.querySelectorAll("[data-task-id]"))
    .find((item) => item.dataset.taskId === taskId && item.dataset.taskAction === action);

  control?.focus();
}

function findTaskItem(taskId) {
  return Array.from(elements.taskList.querySelectorAll(".task-item"))
    .find((item) => item.dataset.taskId === taskId) ?? null;
}

function setTaskPending(taskId, isPending) {
  const item = findTaskItem(taskId);

  if (!item) {
    return;
  }

  item.classList.toggle("is-busy", isPending);
  item.setAttribute("aria-busy", String(isPending));
  item.querySelector(".task-item__pending").hidden = !isPending;

  for (const control of item.querySelectorAll("button, input")) {
    control.setAttribute("aria-disabled", String(isPending));
  }
}

async function loadLists() {
  listsController?.abort();
  const controller = new AbortController();
  listsController = controller;

  state.listsStatus = "loading";
  state.listsError = "";
  renderSidebar();
  renderWorkspace();

  try {
    const payload = await request("/api/lists", { signal: controller.signal });

    if (controller !== listsController) {
      return;
    }

    const lists = parseLists(payload);
    const selectionStillExists = lists.some((list) => list.id === state.selectedListId);

    state.lists = lists;
    state.listsStatus = "ready";
    state.selectedListId = selectionStillExists
      ? state.selectedListId
      : lists[0]?.id ?? null;

    renderSidebar();

    if (state.selectedListId) {
      await loadTasks();
    } else {
      tasksController?.abort();
      state.tasks = [];
      state.tasksStatus = "idle";
      renderWorkspace();
    }
  } catch (error) {
    if (error.name === "AbortError" || controller !== listsController) {
      return;
    }

    tasksController?.abort();
    state.listsStatus = "error";
    state.listsError = getErrorMessage(error);
    state.tasks = [];
    state.tasksStatus = "idle";
    renderSidebar();
    renderWorkspace();
  }
}

async function loadTasks({ focusInput = false } = {}) {
  if (!state.selectedListId) {
    tasksController?.abort();
    state.tasks = [];
    state.tasksStatus = "idle";
    renderWorkspace();
    return;
  }

  tasksController?.abort();
  const controller = new AbortController();
  const listId = state.selectedListId;
  tasksController = controller;

  state.tasks = [];
  state.tasksStatus = "loading";
  state.tasksError = "";
  renderWorkspace();

  try {
    const payload = await request(`/api/tasks?listId=${encodeURIComponent(listId)}`, {
      signal: controller.signal,
    });

    if (controller !== tasksController || listId !== state.selectedListId) {
      return;
    }

    state.tasks = parseTasks(payload);
    state.tasksStatus = "ready";
    renderWorkspace();

    if (focusInput) {
      elements.taskTitle.focus();
    }
  } catch (error) {
    if (error.name === "AbortError" || controller !== tasksController || listId !== state.selectedListId) {
      return;
    }

    state.tasksStatus = "error";
    state.tasksError = getErrorMessage(error);
    renderWorkspace();

    if (focusInput) {
      focusListButton(listId);
    }
  }
}

async function selectList(listId, { focusList = false, focusTaskInput = false } = {}) {
  const id = String(listId);

  if (!state.lists.some((list) => list.id === id)) {
    return;
  }

  state.selectedListId = id;
  renderSidebar(focusList ? id : null);
  renderWorkspace();
  await loadTasks({ focusInput: focusTaskInput });
}

function clearFieldError(input, errorElement) {
  input.removeAttribute("aria-invalid");
  input.setCustomValidity("");
  errorElement.textContent = "";
  errorElement.hidden = true;
}

function showFieldError(input, errorElement, message) {
  errorElement.textContent = message;
  errorElement.hidden = false;
  input.setAttribute("aria-invalid", "true");
  input.focus();
}

function readRequiredValue(input, errorElement, label) {
  const value = input.value.trim();

  if (!value) {
    input.setCustomValidity(`Saisissez ${label}.`);
    input.reportValidity();
    return null;
  }

  input.setCustomValidity("");
  return value;
}

function setSubmitBusy(button, isBusy, busyLabel, idleLabel) {
  const label = button.querySelector(".button__label");
  const spinner = button.querySelector(".button__spinner");

  button.disabled = isBusy;
  button.setAttribute("aria-busy", String(isBusy));
  label.textContent = isBusy ? busyLabel : idleLabel;
  spinner.hidden = !isBusy;
}

function setFormDialogBusy(dialog, button, isBusy, busyLabel, idleLabel) {
  dialog.setAttribute("aria-busy", String(isBusy));
  dialog.querySelector(".text-input").readOnly = isBusy;

  for (const closeButton of dialog.querySelectorAll("[data-close-dialog]")) {
    closeButton.disabled = isBusy;
  }

  setSubmitBusy(button, isBusy, busyLabel, idleLabel);
}

function openListDialog(mode, list = null) {
  const isCreate = mode === "create";

  listDialogContext = { mode, id: list?.id ?? null };
  elements.listDialogTitle.textContent = isCreate ? "Nouvelle liste" : "Renommer la liste";
  elements.listName.value = isCreate ? "" : list.name;
  elements.listSubmit.dataset.idleLabel = isCreate ? "Créer la liste" : "Enregistrer";
  clearFieldError(elements.listName, elements.listNameError);
  setFormDialogBusy(elements.listDialog, elements.listSubmit, false, "Enregistrement…", elements.listSubmit.dataset.idleLabel);
  elements.listDialog.showModal();
  elements.listName.focus();
  elements.listName.select();
}

function openTaskDialog(task) {
  taskDialogContext = { id: task.id, listId: task.listId };
  elements.taskEditTitle.value = task.title;
  clearFieldError(elements.taskEditTitle, elements.taskEditError);
  setFormDialogBusy(elements.taskDialog, elements.taskEditSubmit, false, "Enregistrement…", "Enregistrer");
  elements.taskDialog.showModal();
  elements.taskEditTitle.focus();
  elements.taskEditTitle.select();
}

function openDeleteDialog(kind, item) {
  const isList = kind === "list";

  deleteDialogContext = { kind, id: item.id, listId: item.listId ?? null };
  elements.deleteDialogTitle.textContent = isList ? "Supprimer la liste ?" : "Supprimer la tâche ?";
  elements.deleteMessage.textContent = isList
    ? `La liste « ${item.name} » et toutes ses tâches seront supprimées.`
    : `La tâche « ${item.title} » sera supprimée.`;
  elements.deleteConfirm.dataset.idleLabel = isList ? "Supprimer la liste" : "Supprimer la tâche";
  elements.deleteError.textContent = "";
  elements.deleteError.hidden = true;
  elements.deleteDialog.setAttribute("aria-busy", "false");
  elements.deleteClose.disabled = false;
  elements.deleteCancel.disabled = false;
  setSubmitBusy(elements.deleteConfirm, false, "Suppression…", elements.deleteConfirm.dataset.idleLabel);
  elements.deleteDialog.showModal();
  elements.deleteCancel.focus();
}

function setDeleteBusy(isBusy) {
  const idleLabel = elements.deleteConfirm.dataset.idleLabel;

  elements.deleteDialog.setAttribute("aria-busy", String(isBusy));
  elements.deleteClose.disabled = isBusy;
  elements.deleteCancel.disabled = isBusy;
  setSubmitBusy(elements.deleteConfirm, isBusy, "Suppression…", idleLabel);
}

function setAddTaskBusy(isBusy) {
  state.isAddingTask = isBusy;
  elements.taskForm.setAttribute("aria-busy", String(isBusy));
  elements.taskTitle.readOnly = isBusy;
  setSubmitBusy(elements.addTaskButton, isBusy, "Ajout…", "Ajouter");
}

function showToast(message, type = "success") {
  const fragment = elements.toastTemplate.content.cloneNode(true);
  const toast = fragment.querySelector(".toast");
  const messageElement = fragment.querySelector(".toast__message");
  const closeButton = fragment.querySelector(".toast__close");
  let timeout;

  toast.classList.add(`toast--${type}`);
  messageElement.textContent = message;

  const remove = () => {
    window.clearTimeout(timeout);
    toast.remove();
  };

  const schedule = () => {
    window.clearTimeout(timeout);
    timeout = window.setTimeout(remove, 5000);
  };

  const pause = () => window.clearTimeout(timeout);

  closeButton.addEventListener("click", remove);
  toast.addEventListener("mouseenter", pause);
  toast.addEventListener("mouseleave", schedule);
  toast.addEventListener("focusin", pause);
  toast.addEventListener("focusout", () => {
    if (!toast.contains(document.activeElement)) {
      schedule();
    }
  });

  elements.toastRegion.append(fragment);

  while (elements.toastRegion.children.length > 3) {
    elements.toastRegion.firstElementChild.remove();
  }

  schedule();
}

async function addTask(event) {
  event.preventDefault();

  const list = getSelectedList();

  if (state.isAddingTask || !list || state.tasksStatus !== "ready") {
    return;
  }

  const title = readRequiredValue(elements.taskTitle, elements.taskFormError, "un titre de tâche");

  if (!title) {
    return;
  }

  const listId = list.id;
  clearFieldError(elements.taskTitle, elements.taskFormError);
  setAddTaskBusy(true);

  try {
    const payload = await request("/api/tasks", {
      method: "POST",
      body: { listId, title },
    });
    const task = parseTask(payload);

    updateListCounts(listId, null, task);
    elements.taskTitle.value = "";
    renderSidebar();

    if (state.selectedListId === listId && state.tasksStatus === "ready") {
      state.tasks.push(task);
      renderWorkspace();
    }

    showToast("Tâche ajoutée.");
  } catch (error) {
    showFieldError(elements.taskTitle, elements.taskFormError, getErrorMessage(error));
    showToast(getErrorMessage(error), "error");
  } finally {
    setAddTaskBusy(false);

    if (state.selectedListId === listId && state.tasksStatus === "ready") {
      elements.taskTitle.focus();
    }
  }
}

async function toggleTask(taskId, completed) {
  const task = getTask(taskId);

  if (!task || state.pendingTaskIds.has(taskId) || task.completed === completed) {
    return;
  }

  state.pendingTaskIds.add(taskId);
  setTaskPending(taskId, true);

  try {
    const payload = await request(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: { completed },
    });
    const updatedTask = parseTask(payload);
    const taskIndex = state.tasks.findIndex((item) => item.id === taskId);

    if (taskIndex !== -1) {
      state.tasks[taskIndex] = updatedTask;
    }

    updateListCounts(task.listId, task, updatedTask);
    state.pendingTaskIds.delete(taskId);
    renderSidebar();

    if (state.selectedListId === task.listId && state.tasksStatus === "ready") {
      renderWorkspace();
    }

    focusTaskControl(taskId, "toggle");
    showToast(updatedTask.completed ? "Tâche terminée." : "Tâche rouverte.");
  } catch (error) {
    state.pendingTaskIds.delete(taskId);
    setTaskPending(taskId, false);

    const currentTask = getTask(taskId);

    if (currentTask) {
      const checkbox = Array.from(elements.taskList.querySelectorAll("input[data-task-id]"))
        .find((input) => input.dataset.taskId === taskId);
      if (checkbox) {
        checkbox.checked = currentTask.completed;
      }
    }

    focusTaskControl(taskId, "toggle");
    showToast(getErrorMessage(error), "error");
  }
}

async function submitListForm(event) {
  event.preventDefault();

  if (!listDialogContext || elements.listDialog.getAttribute("aria-busy") === "true") {
    return;
  }

  const name = readRequiredValue(elements.listName, elements.listNameError, "un nom de liste");

  if (!name) {
    return;
  }

  const context = listDialogContext;
  const isCreate = context.mode === "create";
  const idleLabel = isCreate ? "Créer la liste" : "Enregistrer";

  clearFieldError(elements.listName, elements.listNameError);
  setFormDialogBusy(elements.listDialog, elements.listSubmit, true, isCreate ? "Création…" : "Enregistrement…", idleLabel);

  try {
    const payload = await request(isCreate ? "/api/lists" : `/api/lists/${encodeURIComponent(context.id)}`, {
      method: isCreate ? "POST" : "PATCH",
      body: { name },
    });
    const list = parseList(payload);

    if (isCreate) {
      state.lists.push(list);
      state.listsStatus = "ready";
      state.selectedListId = list.id;
    } else {
      const index = state.lists.findIndex((item) => item.id === context.id);

      if (index !== -1) {
        state.lists[index] = list;
      }
    }

    elements.listDialog.close();
    renderSidebar();
    renderWorkspace();

    if (isCreate) {
      await loadTasks({ focusInput: true });
    }

    showToast(isCreate ? "Liste créée." : "Liste renommée.");
  } catch (error) {
    showFieldError(elements.listName, elements.listNameError, getErrorMessage(error));
    showToast(getErrorMessage(error), "error");
  } finally {
    if (elements.listDialog.open) {
      setFormDialogBusy(elements.listDialog, elements.listSubmit, false, "Enregistrement…", idleLabel);
    }
  }
}

async function submitTaskForm(event) {
  event.preventDefault();

  if (!taskDialogContext || elements.taskDialog.getAttribute("aria-busy") === "true") {
    return;
  }

  const title = readRequiredValue(elements.taskEditTitle, elements.taskEditError, "un titre de tâche");

  if (!title) {
    return;
  }

  const context = taskDialogContext;
  clearFieldError(elements.taskEditTitle, elements.taskEditError);
  setFormDialogBusy(elements.taskDialog, elements.taskEditSubmit, true, "Enregistrement…", "Enregistrer");

  try {
    const payload = await request(`/api/tasks/${encodeURIComponent(context.id)}`, {
      method: "PATCH",
      body: { title },
    });
    const updatedTask = parseTask(payload);
    const taskIndex = state.tasks.findIndex((task) => task.id === context.id);

    if (taskIndex !== -1) {
      state.tasks[taskIndex] = updatedTask;
    }

    elements.taskDialog.close();
    renderSidebar();

    if (state.selectedListId === context.listId && state.tasksStatus === "ready") {
      renderWorkspace();
    }

    focusTaskControl(context.id, "edit");
    showToast("Tâche modifiée.");
  } catch (error) {
    showFieldError(elements.taskEditTitle, elements.taskEditError, getErrorMessage(error));
    showToast(getErrorMessage(error), "error");
  } finally {
    if (elements.taskDialog.open) {
      setFormDialogBusy(elements.taskDialog, elements.taskEditSubmit, false, "Enregistrement…", "Enregistrer");
    }
  }
}

async function confirmDelete() {
  if (!deleteDialogContext || elements.deleteDialog.getAttribute("aria-busy") === "true") {
    return;
  }

  const context = deleteDialogContext;
  const isList = context.kind === "list";
  const endpoint = isList ? `/api/lists/${encodeURIComponent(context.id)}` : `/api/tasks/${encodeURIComponent(context.id)}`;

  elements.deleteError.textContent = "";
  elements.deleteError.hidden = true;
  setDeleteBusy(true);

  try {
    await request(endpoint, { method: "DELETE" });

    if (isList) {
      const listIndex = state.lists.findIndex((list) => list.id === context.id);
      const wasSelected = state.selectedListId === context.id;

      if (listIndex !== -1) {
        state.lists.splice(listIndex, 1);
      }

      if (wasSelected) {
        tasksController?.abort();
        state.selectedListId = state.lists[Math.min(Math.max(listIndex, 0), state.lists.length - 1)]?.id ?? null;
        state.tasks = [];
        state.tasksStatus = "idle";
      }

      elements.deleteDialog.close();
      renderSidebar();
      renderWorkspace();

      if (wasSelected && state.selectedListId) {
        await selectList(state.selectedListId, { focusList: true });
      } else if (!state.selectedListId) {
        elements.newListButton.focus();
      }

      showToast("Liste supprimée.");
      return;
    }

    const taskIndex = state.tasks.findIndex((task) => task.id === context.id);
    const deletedTask = taskIndex === -1 ? null : state.tasks[taskIndex];

    if (deletedTask) {
      state.tasks.splice(taskIndex, 1);
      updateListCounts(context.listId, deletedTask, null);
    }

    elements.deleteDialog.close();
    renderSidebar();

    if (state.selectedListId === context.listId && state.tasksStatus === "ready") {
      renderWorkspace();
      const nextTask = state.tasks[Math.min(Math.max(taskIndex, 0), state.tasks.length - 1)];

      if (nextTask) {
        focusTaskControl(nextTask.id, "edit");
      } else {
        elements.taskTitle.focus();
      }
    }

    showToast("Tâche supprimée.");
  } catch (error) {
    const message = getErrorMessage(error);
    elements.deleteError.textContent = message;
    elements.deleteError.hidden = false;
    showToast(message, "error");
  } finally {
    if (elements.deleteDialog.open) {
      setDeleteBusy(false);
    }
  }
}

function applyTheme(theme, persist = true) {
  const isDark = theme === "dark";
  const label = isDark ? "Activer le thème clair" : "Activer le thème sombre";

  elements.root.dataset.theme = theme;
  elements.themeToggle.setAttribute("aria-pressed", String(isDark));
  elements.themeToggle.setAttribute("aria-label", label);
  elements.themeToggle.title = label;

  if (persist) {
    try {
      window.localStorage.setItem("todo-theme", theme);
    } catch {
      // The selected theme still works when storage is unavailable.
    }
  }
}

function initializeTheme() {
  let theme = "light";

  try {
    const savedTheme = window.localStorage.getItem("todo-theme");

    if (savedTheme === "light" || savedTheme === "dark") {
      theme = savedTheme;
    } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
      theme = "dark";
    }
  } catch {
    // A light theme remains available without storage or matchMedia.
  }

  applyTheme(theme, false);
}

function bindEvents() {
  window.addEventListener("todo:unauthorized", () => {
    showLogin("Votre session a expiré. Reconnectez-vous.");
  });

  elements.logoutButton.addEventListener("click", logout);

  elements.themeToggle.addEventListener("click", () => {
    applyTheme(elements.root.dataset.theme === "dark" ? "light" : "dark");
  });

  elements.newListButton.addEventListener("click", () => openListDialog("create"));
  elements.stateNewList.addEventListener("click", () => openListDialog("create"));
  elements.listsRetry.addEventListener("click", loadLists);
  elements.contentRetry.addEventListener("click", () => {
    if (elements.contentRetry.dataset.retry === "lists") {
      loadLists();
    } else {
      loadTasks();
    }
  });

  elements.listItems.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-list-id]");

    if (!button) {
      return;
    }

    selectList(button.dataset.listId, { focusList: true });
  });

  elements.renameListButton.addEventListener("click", () => {
    const list = getSelectedList();

    if (list) {
      openListDialog("rename", list);
    }
  });

  elements.deleteListButton.addEventListener("click", () => {
    const list = getSelectedList();

    if (list) {
      openDeleteDialog("list", list);
    }
  });

  elements.taskForm.addEventListener("submit", addTask);
  elements.taskTitle.addEventListener("input", () => {
    clearFieldError(elements.taskTitle, elements.taskFormError);
  });

  elements.taskList.addEventListener("change", (event) => {
    const checkbox = event.target.closest('input[data-task-action="toggle"]');

    if (!checkbox) {
      return;
    }

    const task = getTask(checkbox.dataset.taskId);

    if (state.pendingTaskIds.has(checkbox.dataset.taskId)) {
      checkbox.checked = task?.completed ?? false;
      return;
    }

    toggleTask(checkbox.dataset.taskId, checkbox.checked);
  });

  elements.taskList.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-task-action]");

    if (!button || state.pendingTaskIds.has(button.dataset.taskId)) {
      return;
    }

    const task = getTask(button.dataset.taskId);

    if (!task) {
      return;
    }

    if (button.dataset.taskAction === "edit") {
      openTaskDialog(task);
    } else if (button.dataset.taskAction === "delete") {
      openDeleteDialog("task", task);
    }
  });

  elements.listForm.addEventListener("submit", submitListForm);
  elements.listName.addEventListener("input", () => {
    clearFieldError(elements.listName, elements.listNameError);
  });
  elements.taskEditForm.addEventListener("submit", submitTaskForm);
  elements.taskEditTitle.addEventListener("input", () => {
    clearFieldError(elements.taskEditTitle, elements.taskEditError);
  });
  elements.deleteConfirm.addEventListener("click", confirmDelete);
  elements.deleteClose.addEventListener("click", () => elements.deleteDialog.close());
  elements.deleteCancel.addEventListener("click", () => elements.deleteDialog.close());

  document.addEventListener("click", (event) => {
    const closeButton = event.target.closest("[data-close-dialog]");

    if (closeButton) {
      closeButton.closest("dialog").close();
    }
  });

  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("cancel", (event) => {
      if (dialog.getAttribute("aria-busy") === "true") {
        event.preventDefault();
      }
    });

    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog || dialog.getAttribute("aria-busy") === "true") {
        return;
      }

      const rect = dialog.getBoundingClientRect();
      const isOutside = event.clientX < rect.left
        || event.clientX > rect.right
        || event.clientY < rect.top
        || event.clientY > rect.bottom;

      if (isOutside) {
        dialog.close();
      }
    });
  }

  elements.listDialog.addEventListener("close", () => {
    listDialogContext = null;
  });
  elements.taskDialog.addEventListener("close", () => {
    taskDialogContext = null;
  });
  elements.deleteDialog.addEventListener("close", () => {
    deleteDialogContext = null;
  });
}

initializeTheme();
readAuthRedirect();
bindEvents();
renderSidebar();
renderWorkspace();
checkSession();
