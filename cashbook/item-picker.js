/* Store each selected master label on its own line in the existing item field. */
(() => {
  const byId = id => document.getElementById(id);
  const item = byId('item'), search = byId('pickerSearch');
  const list = byId('pickerList'), add = byId('pickerAddBtn'), itemButton = byId('itemPickerBtn');
  const help = byId('pickerTitle').nextElementSibling;
  const storeHelp = help.textContent;
  const labelsIn = value => value.split(/\r?\n/).map(label => label.trim()).filter(Boolean);
  const originalOpen = window.openPicker, originalClose = window.closePicker;
  const originalRender = window.renderPickerList, originalSelect = window.selectChoice;
  const originalAdd = window.addFromPicker, originalCloseAdd = window.closeChoiceAdd;
  const originalSaveChoice = window.saveChoiceMaster, rememberChoice = window.rememberChoice;

  const originalEdit = byId('editItem');
  const itemLengthLimit = originalEdit.maxLength;
  const edit = document.createElement('textarea');
  edit.id = 'editItem';
  edit.rows = 2;
  edit.maxLength = itemLengthLimit;
  edit.placeholder = '複数ある場合は1行に1品ずつ入力';
  originalEdit.replaceWith(edit);
  edit.previousElementSibling.htmlFor = edit.id;
  const editButton = document.createElement('button');
  editButton.type = 'button';
  editButton.id = 'editItemPickerBtn';
  editButton.className = 'btn';
  editButton.textContent = '候補から品名を選ぶ';
  editButton.onclick = () => openItems(edit, editButton);
  edit.after(editButton);

  const selectedText = document.createElement('div');
  selectedText.id = 'selectedCashbookItems';
  selectedText.className = 'small hidden';
  selectedText.setAttribute('role', 'status');
  search.after(selectedText);
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.id = 'applyCashbookItems';
  apply.className = 'save hidden';
  add.after(apply);

  let draft = null;
  let savingNewChoice = false;

  function showSelection() {
    const labels = [...draft.labels];
    const tooLong = labels.join('\n').length > itemLengthLimit;
    const summary = labels.length ? '選択中　' + labels.join('、') : '品名を選んでください。';
    selectedText.textContent = tooLong ? '品名は合計' + itemLengthLimit + '文字までです。選択を減らしてください。 ' + summary : summary;
    apply.disabled = tooLong;
    apply.textContent = '選択を反映（' + labels.length + '件）';
  }

  function renderItemChoices() {
    const query = search.value.trim().toLowerCase();
    const candidates = new Set(choices.filter(choice => choice.kind === 'item' && choice.sort_order !== 2147483647).map(choice => choice.label));
    draft.labels.forEach(label => candidates.add(label));
    list.replaceChildren();
    for (const label of candidates) {
      if (!label.toLowerCase().includes(query)) continue;
      const row = document.createElement('label');
      const checkbox = document.createElement('input');
      row.className = 'cashbook-item-choice';
      checkbox.type = 'checkbox';
      checkbox.checked = draft.labels.has(label);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) draft.labels.add(label);
        else draft.labels.delete(label);
        showSelection();
      });
      const name = document.createElement('span');
      name.textContent = label;
      row.append(checkbox, name);
      list.append(row);
    }
    if (!list.childElementCount) {
      const empty = document.createElement('div');
      empty.className = 'picker-empty';
      empty.textContent = query ? '一致する品名がありません。' : '下のボタンから品名を追加できます。';
      list.append(empty);
    }
    showSelection();
  }

  function openItems(target, opener) {
    draft = { target, opener, labels: new Set(labelsIn(target.value)) };
    pickerKind = 'item';
    byId('pickerTitle').textContent = '品名を選択';
    help.textContent = '複数選べます。選んだら下のボタンで反映します。';
    add.textContent = '＋ 新しい品名を追加';
    search.value = '';
    selectedText.classList.remove('hidden');
    apply.classList.remove('hidden');
    show('pickerOverlay');
    renderItemChoices();
  }

  window.openPicker = type => {
    if (type === 'item') return openItems(item, itemButton);
    help.textContent = storeHelp;
    return originalOpen(type);
  };
  window.renderPickerList = () => draft ? renderItemChoices() : originalRender();
  window.closePicker = () => {
    const opener = draft?.opener;
    draft = null;
    selectedText.classList.add('hidden');
    apply.classList.add('hidden');
    originalClose();
    opener?.focus();
  };

  apply.onclick = () => {
    const { target, labels } = draft;
    target.value = [...labels].join('\n');
    if (target === item) {
      if (labels.size) {
        const text = byId('itemPickerText');
        text.textContent = [...labels].join('、');
        text.classList.remove('placeholder');
        itemButton.classList.add('selected');
      } else {
        clearPickerValue('item');
      }
    }
    window.closePicker();
  };

  window.addFromPicker = () => {
    if (!draft) return originalAdd();
    hide('pickerOverlay');
    openChoiceAdd('item');
  };
  window.selectChoice = (type, encoded) => {
    if (type !== 'item' || !draft) return originalSelect(type, encoded);
    const label = decodeURIComponent(encoded);
    draft.labels.add(label);
    search.value = '';
  };
  window.saveChoiceMaster = async () => {
    if (!draft) return originalSaveChoice();
    if (savingNewChoice) return;
    savingNewChoice = true;
    try {
      await originalSaveChoice();
    } finally {
      savingNewChoice = false;
    }
  };
  window.closeChoiceAdd = () => {
    if (savingNewChoice) return;
    originalCloseAdd();
    if (draft && choiceAddKind === 'item') {
      show('pickerOverlay');
      renderItemChoices();
    }
  };

  // A purchase containing several items must not become a single master candidate.
  window.rememberChoice = (type, value) => type === 'item'
    ? Promise.all([...new Set(labelsIn(value))].map(label => rememberChoice(type, label)))
    : rememberChoice(type, value);
})();
