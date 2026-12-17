/**
 * Konglo Aufgaben – Gmail-Add-on.
 *
 * Seitenleiste neben jeder Mail: Bereich, Projekt, Fälligkeit, Priorität und
 * Zuständige wählen, „Als Aufgabe anlegen“ – die Aufgabe landet in
 * konglodigital (/admin/aufgaben), mit Absender, Betreff, Auszug und Link
 * zurück zur Mail. Titel ist der Betreff.
 *
 * Schnittstelle: src/app/api/tasks/inbound/* im Repo. Einrichtung: README.md.
 *
 * Script Properties (Projekteinstellungen → Script-Properties):
 *   KONGLO_BASE_URL  z. B. https://digital.konglomerat.org (ohne / am Ende)
 *   KONGLO_SECRET    derselbe Wert wie TASKS_INBOUND_SECRET auf dem Server
 *
 * Wer klickt, weist sich mit Googles Identitäts-Token aus (ScriptApp.
 * getIdentityToken); der Server prüft es gegen TASKS_INBOUND_GOOGLE_CLIENT_ID.
 */

const PRIORITIES = ['Hoch', 'Mittel', 'Niedrig'];
const OPTIONS_CACHE_SECONDS = 300;

// ───────────────────────── Einstiegspunkte ─────────────────────────

/** Seitenleiste ohne geöffnete Mail. */
function onHomepage() {
  const section = CardService.newCardSection()
    .addWidget(CardService.newTextParagraph()
      .setText('Öffne eine Mail, um sie als Aufgabe festzuhalten.'));
  const base = config_().baseUrl;
  if (base) section.addWidget(openButton_('Aufgaben öffnen', base + '/admin/aufgaben'));
  return CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader().setTitle('Konglo Aufgaben'))
    .addSection(section)
    .build();
}

/** Seitenleiste neben einer geöffneten Mail. */
function onGmailMessage(e) {
  try {
    return buildMessageCard_(getMessage_(e), {});
  } catch (err) {
    return errorCard_(err);
  }
}

// ───────────────────────── Karte ─────────────────────────

function buildMessageCard_(message, state) {
  const subject = message.getSubject() || '(ohne Betreff)';
  const messageId = messageIdOf_(message);
  const options = loadOptions_();
  const card = CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader()
      .setTitle('Als Aufgabe festhalten')
      .setSubtitle(subject));

  // Schon erfasste Aufgaben zu dieser Mail (aus allen Listen, die ich sehe).
  const existing = messageId ? api_('get', '/api/tasks/inbound/status', { messageId: messageId }).tasks : [];
  if (existing.length) {
    const section = CardService.newCardSection().setHeader('Schon erfasst');
    existing.forEach((task) => {
      const bottom = task.done
        ? 'Erledigt' + (task.doneBy ? ' von ' + task.doneBy : '')
        : 'Offen' + (task.assignees.length ? ' · ' + task.assignees.join(', ') : '');
      const row = CardService.newDecoratedText()
        .setTopLabel(task.board + ' · ' + task.project)
        .setText(task.title)
        .setBottomLabel(bottom)
        .setWrapText(true);
      if (!task.done) {
        row.setButton(CardService.newTextButton()
          .setText('Erledigt')
          .setOnClickAction(action_('onMarkDone', { taskId: task.id, messageId: message.getId() })));
      }
      section.addWidget(row);
    });
    card.addSection(section);
  }

  if (!options.boards.length) {
    card.addSection(CardService.newCardSection().addWidget(CardService.newTextParagraph()
      .setText('Du hast in konglodigital keine Aufgabenliste.')));
    return card.build();
  }

  // Formular. Wechselt der Bereich, baut sich die Karte mit dessen Projekten
  // neu; alle anderen Felder wechseln ohne Serveraufruf.
  const board = options.boards.filter((b) => b.id === state.board)[0] || options.boards[0];
  const projectName = board.projects.indexOf(state.project) >= 0 ? state.project : board.projects[0];

  const boardInput = CardService.newSelectionInput()
    .setType(CardService.SelectionInputType.DROPDOWN)
    .setFieldName('board')
    .setTitle('Bereich')
    .setOnChangeAction(action_('onRerender', { messageId: message.getId() }));
  options.boards.forEach((b) => boardInput.addItem(b.label, b.id, b.id === board.id));

  const projectInput = CardService.newSelectionInput()
    .setType(CardService.SelectionInputType.DROPDOWN)
    .setFieldName('project')
    .setTitle('Projekt');
  board.projects.forEach((name) => projectInput.addItem(name, name, name === projectName));

  const dueInput = CardService.newDatePicker().setFieldName('due').setTitle('Fällig');
  if (state.dueMs) dueInput.setValueInMsSinceEpoch(Number(state.dueMs));

  const priorityInput = CardService.newSelectionInput()
    .setType(CardService.SelectionInputType.RADIO_BUTTON)
    .setFieldName('priority')
    .setTitle('Priorität');
  PRIORITIES.forEach((p) => priorityInput.addItem(p, p, p === (state.priority || 'Mittel')));

  card.addSection(CardService.newCardSection()
    .addWidget(boardInput)
    .addWidget(projectInput)
    .addWidget(dueInput)
    .addWidget(priorityInput));

  // Zuständige: eingeklappt, weil die Liste lang sein kann.
  if (options.people.length) {
    const chosen = state.assignees || [];
    const assigneeInput = CardService.newSelectionInput()
      .setType(CardService.SelectionInputType.CHECK_BOX)
      .setFieldName('assignees')
      .setTitle('Zuweisen an');
    options.people.forEach((person) => assigneeInput.addItem(
      person.email === options.me.email ? person.name + ' (ich)' : person.name,
      person.email,
      chosen.indexOf(person.email) >= 0));
    card.addSection(CardService.newCardSection()
      .setHeader('Zuweisen an' + (chosen.length ? ' (' + chosen.length + ')' : ''))
      .setCollapsible(true)
      .setNumUncollapsibleWidgets(0)
      .addWidget(assigneeInput));
  }

  card.addSection(CardService.newCardSection()
    .addWidget(CardService.newTextInput()
      .setFieldName('notes').setTitle('Notiz').setMultiline(true)
      .setValue(state.notes || ''))
    .addWidget(CardService.newTextButton()
      .setText('Als Aufgabe anlegen')
      .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
      .setOnClickAction(action_('onCreateTask', { messageId: message.getId() })))
    .addWidget(openButton_('Aufgaben öffnen', config_().baseUrl + '/admin/aufgaben?board=' + board.id)));

  return card.build();
}

function errorCard_(err) {
  console.error(err);
  return CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader().setTitle('Konglo Aufgaben'))
    .addSection(CardService.newCardSection().addWidget(
      CardService.newTextParagraph().setText(String(err.message || err))))
    .build();
}

// ───────────────────────── Knöpfe ─────────────────────────

/** Bereich gewechselt: Karte neu bauen, Eingaben behalten. */
function onRerender(e) {
  try {
    return update_(buildMessageCard_(getMessage_(e), stateFromForm_(e)));
  } catch (err) {
    return notify_('Fehler: ' + err.message);
  }
}

function onCreateTask(e) {
  try {
    const message = getMessage_(e);
    const state = stateFromForm_(e);
    const result = api_('post', '/api/tasks/inbound', null, {
      board: state.board,
      project: state.project,
      title: message.getSubject() || '(ohne Betreff)',
      dueDate: input_(e, 'due'),
      priority: state.priority,
      notes: state.notes,
      assignees: state.assignees,
      email: {
        messageId: messageIdOf_(message),
        from: message.getFrom(),
        subject: message.getSubject(),
        date: message.getDate().toISOString(),
        snippet: snippet_(message),
      },
    });
    let text = result.duplicate ? 'War dort schon erfasst.' : 'Aufgabe angelegt.';
    if (result.unknownAssignees && result.unknownAssignees.length) {
      text += ' Nicht zugewiesen: ' + result.unknownAssignees.join(', ');
    }
    return CardService.newActionResponseBuilder()
      .setNotification(CardService.newNotification().setText(text))
      .setNavigation(CardService.newNavigation().updateCard(buildMessageCard_(message, {})))
      .build();
  } catch (err) {
    return notify_('Fehler: ' + err.message);
  }
}

function onMarkDone(e) {
  try {
    const message = getMessage_(e);
    api_('post', '/api/tasks/inbound/done', null, { taskId: param_(e, 'taskId'), done: true });
    return CardService.newActionResponseBuilder()
      .setNotification(CardService.newNotification().setText('Als erledigt markiert.'))
      .setNavigation(CardService.newNavigation().updateCard(buildMessageCard_(message, stateFromForm_(e))))
      .build();
  } catch (err) {
    return notify_('Fehler: ' + err.message);
  }
}

// ───────────────────────── konglodigital ─────────────────────────

function config_() {
  const props = PropertiesService.getScriptProperties();
  return {
    baseUrl: String(props.getProperty('KONGLO_BASE_URL') || '').replace(/\/+$/, ''),
    secret: props.getProperty('KONGLO_SECRET') || '',
  };
}

/**
 * Aufruf der Schnittstelle. Wer klickt, belegt ein von Google signiertes
 * Identitäts-Token (Scope openid + userinfo.email); der Server liest die
 * Mailadresse daraus, nicht aus einem frei wählbaren Feld.
 */
function api_(method, path, query, payload) {
  const cfg = config_();
  if (!cfg.baseUrl || !cfg.secret) {
    throw new Error('Add-on ist nicht eingerichtet: KONGLO_BASE_URL und KONGLO_SECRET fehlen in den Script Properties.');
  }
  const identityToken = ScriptApp.getIdentityToken();
  if (!identityToken) throw new Error('Google hat kein Identitäts-Token geliefert. Add-on neu autorisieren.');
  const params = query || {};
  const keys = Object.keys(params);
  const qs = method === 'get' && keys.length
    ? '?' + keys.map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k])).join('&')
    : '';
  const options = {
    method: method,
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + cfg.secret, 'X-Google-Id-Token': identityToken },
  };
  if (method !== 'get') {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload || {});
  }
  const response = UrlFetchApp.fetch(cfg.baseUrl + path + qs, options);
  let body = {};
  try { body = JSON.parse(response.getContentText() || '{}'); } catch (err) { body = {}; }
  if (response.getResponseCode() >= 300) {
    throw new Error(body.error || 'konglodigital antwortet mit ' + response.getResponseCode());
  }
  return body;
}

/** Listen, Projekte und Personen – pro Person 5 Minuten zwischengespeichert. */
function loadOptions_() {
  const cache = CacheService.getUserCache();
  const cached = cache.get('options');
  if (cached) return JSON.parse(cached);
  const options = api_('get', '/api/tasks/inbound/options');
  try { cache.put('options', JSON.stringify(options), OPTIONS_CACHE_SECONDS); } catch (err) { /* zu groß */ }
  return options;
}

// ───────────────────────── Hilfsfunktionen ─────────────────────────

function getMessage_(e) {
  if (e.gmail && e.gmail.accessToken) {
    GmailApp.setCurrentMessageAccessToken(e.gmail.accessToken);
  }
  const id = (e.gmail && e.gmail.messageId) || param_(e, 'messageId');
  return GmailApp.getMessageById(id);
}

/** Message-ID-Header – in allen weitergeleiteten Kopien gleich. */
function messageIdOf_(message) {
  return String(message.getHeader('Message-ID') || '').replace(/^<|>$/g, '').trim();
}

function snippet_(message) {
  return String(message.getPlainBody() || '').replace(/\s+/g, ' ').trim().slice(0, 500);
}

function stateFromForm_(e) {
  const inputs = (e.commonEventObject && e.commonEventObject.formInputs) || {};
  const due = inputs.due && inputs.due.dateInput;
  const assignees = inputs.assignees && inputs.assignees.stringInputs
    ? inputs.assignees.stringInputs.value
    : [];
  return {
    board: input_(e, 'board'),
    project: input_(e, 'project'),
    priority: input_(e, 'priority'),
    notes: input_(e, 'notes'),
    assignees: assignees,
    dueMs: due ? due.msSinceEpoch : null,
  };
}

/** Ein Formularfeld als Text; Datumsfelder als YYYY-MM-DD. */
function input_(e, name) {
  const inputs = (e.commonEventObject && e.commonEventObject.formInputs) || {};
  const field = inputs[name];
  if (!field) return '';
  if (field.stringInputs) return String(field.stringInputs.value[0] || '').trim();
  if (field.dateInput) {
    return Utilities.formatDate(new Date(Number(field.dateInput.msSinceEpoch)), 'UTC', 'yyyy-MM-dd');
  }
  return '';
}

function param_(e, name) {
  const p = (e.commonEventObject && e.commonEventObject.parameters) || e.parameters || {};
  return p[name] || '';
}

function action_(fn, params) {
  return CardService.newAction().setFunctionName(fn).setParameters(params || {});
}

function openButton_(text, url) {
  return CardService.newTextButton()
    .setText(text)
    .setOpenLink(CardService.newOpenLink().setUrl(url));
}

function notify_(text) {
  return CardService.newActionResponseBuilder()
    .setNotification(CardService.newNotification().setText(text))
    .build();
}

function update_(card) {
  return CardService.newActionResponseBuilder()
    .setNavigation(CardService.newNavigation().updateCard(card))
    .build();
}
