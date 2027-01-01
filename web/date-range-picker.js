const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const holidayCache = new Map();

export function easterSundayIso(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toIsoDate(year, month - 1, day);
}

export function brazilHolidaysForYear(year) {
  if (holidayCache.has(year)) return holidayCache.get(year);
  const easter = easterSundayIso(year);
  const entries = [
    [`${year}-01-01`, 'Confraternização Universal'],
    [shiftIsoDate(easter, -48), 'Carnaval (segunda)'],
    [shiftIsoDate(easter, -47), 'Carnaval'],
    [shiftIsoDate(easter, -2), 'Sexta-feira Santa'],
    [easter, 'Páscoa'],
    [`${year}-04-21`, 'Tiradentes'],
    [`${year}-05-01`, 'Dia do Trabalho'],
    [shiftIsoDate(easter, 60), 'Corpus Christi'],
    [`${year}-09-07`, 'Independência do Brasil'],
    [`${year}-10-12`, 'Nossa Sra. Aparecida'],
    [`${year}-11-02`, 'Finados'],
    [`${year}-11-15`, 'Proclamação da República'],
    [`${year}-11-20`, 'Consciência Negra'],
    [`${year}-12-25`, 'Natal']
  ];
  const map = new Map(entries.sort(([a], [b]) => a.localeCompare(b)));
  holidayCache.set(year, map);
  return map;
}

export function holidayName(iso) {
  const parsed = parseIsoDate(iso);
  if (!parsed) return '';
  return brazilHolidaysForYear(parsed.year).get(iso) ?? '';
}

export function nextHolidayRange(now = new Date()) {
  const today = todayIso(now);
  const tomorrow = shiftIsoDate(today, 1);
  const year = now.getFullYear();
  const candidates = [
    ...brazilHolidaysForYear(year).entries(),
    ...brazilHolidaysForYear(year + 1).entries()
  ].sort(([a], [b]) => a.localeCompare(b));
  const next = candidates.find(([iso]) => iso >= tomorrow);
  if (!next) return null;
  const [hIso, name] = next;
  const p = parseIsoDate(hIso);
  const dow = new Date(p.year, p.month, p.day).getDay();
  let startDate = hIso;
  let endDate = shiftIsoDate(hIso, 2);
  if (dow === 1) { startDate = shiftIsoDate(hIso, -3); endDate = hIso; }
  else if (dow === 2) { startDate = shiftIsoDate(hIso, -3); endDate = hIso; }
  else if (dow === 3) { startDate = shiftIsoDate(hIso, -1); endDate = shiftIsoDate(hIso, 2); }
  else if (dow === 4) { startDate = hIso; endDate = shiftIsoDate(hIso, 3); }
  else if (dow === 5) { startDate = hIso; endDate = shiftIsoDate(hIso, 2); }
  else if (dow === 6) { startDate = shiftIsoDate(hIso, -1); endDate = shiftIsoDate(hIso, 1); }
  else if (dow === 0) { startDate = shiftIsoDate(hIso, -2); endDate = hIso; }
  if (startDate < tomorrow) startDate = tomorrow;
  if (endDate <= startDate) endDate = shiftIsoDate(startDate, 2);
  return { startDate, endDate, holidayDate: hIso, name };
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toIsoDate(year, monthIndex, day) {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

export function parseIsoDate(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return { year: y, month: m - 1, day: d };
}

export function formatBrDate(iso) {
  const parsed = parseIsoDate(iso);
  if (!parsed) return '';
  return `${pad2(parsed.day)}/${pad2(parsed.month + 1)}/${parsed.year}`;
}

export function formatShortBrDate(iso) {
  const parsed = parseIsoDate(iso);
  if (!parsed) return '';
  return `${pad2(parsed.day)}/${pad2(parsed.month + 1)}`;
}

export function diffDaysIso(startIso, endIso) {
  const a = parseIsoDate(startIso);
  const b = parseIsoDate(endIso);
  if (!a || !b) return null;
  const msA = Date.UTC(a.year, a.month, a.day);
  const msB = Date.UTC(b.year, b.month, b.day);
  return Math.round((msB - msA) / 86400000);
}

export function todayIso(now = new Date()) {
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

export function shiftIsoDate(iso, days) {
  const p = parseIsoDate(iso);
  if (!p) return '';
  const dt = new Date(p.year, p.month, p.day + days);
  return toIsoDate(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function calendarDateForKey(iso, key) {
  const parsed = parseIsoDate(iso);
  if (!parsed) return null;
  const weekday = new Date(parsed.year, parsed.month, parsed.day).getDay();
  const offsets = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7,
    Home: -weekday,
    End: 6 - weekday
  };
  return Object.hasOwn(offsets, key) ? shiftIsoDate(iso, offsets[key]) : null;
}

export function computePresetRange(preset, { startDate = '', isRoundTrip = false, now = new Date() } = {}) {
  const today = todayIso(now);
  const tomorrow = shiftIsoDate(today, 1);
  if (preset === 'weekend') {
    const base = parseIsoDate(tomorrow);
    const dt = new Date(base.year, base.month, base.day);
    const daysToFri = (5 - dt.getDay() + 7) % 7;
    const fri = shiftIsoDate(tomorrow, daysToFri);
    return { startDate: fri, endDate: shiftIsoDate(fri, 2) };
  }
  if (preset === 'plus7' || preset === 'plus15') {
    const span = preset === 'plus7' ? 7 : 15;
    const anchor = startDate && startDate >= today ? startDate : tomorrow;
    return { startDate: anchor, endDate: shiftIsoDate(anchor, span) };
  }
  if (preset === 'nextHoliday') {
    const hol = nextHolidayRange(now);
    return hol ? { startDate: hol.startDate, endDate: hol.endDate, label: hol.name } : null;
  }
  if (preset === 'nextMonth') {
    const firstNext = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const start = toIsoDate(firstNext.getFullYear(), firstNext.getMonth(), 1);
    const endDay = isRoundTrip ? 15 : new Date(firstNext.getFullYear(), firstNext.getMonth() + 1, 0).getDate();
    return { startDate: start, endDate: toIsoDate(firstNext.getFullYear(), firstNext.getMonth(), endDay) };
  }
  return null;
}

export function applyDatePick({ startDate = '', endDate = '', activeField = 'start', pickedInSession = new Set() }, iso) {
  const picked = new Set(pickedInSession);
  if (activeField === 'start') {
    const nextStart = iso;
    let nextEnd = endDate;
    if (nextEnd && nextEnd < nextStart) {
      nextEnd = '';
      picked.delete('end');
    }
    picked.add('start');
    const nextField = (!picked.has('end') || !nextEnd) ? 'end' : 'start';
    return { startDate: nextStart, endDate: nextEnd, activeField: nextField, open: true, pickedInSession: picked };
  }

  if (startDate && iso < startDate) {
    return { startDate: iso, endDate: '', activeField: 'end', open: true, pickedInSession: new Set(['start']) };
  }
  const nextEnd = iso;
  picked.add('end');
  if (!startDate) {
    return { startDate: '', endDate: nextEnd, activeField: 'start', open: true, pickedInSession: picked };
  }
  return { startDate, endDate: nextEnd, activeField: 'end', open: true, pickedInSession: picked };
}

export function monthMatrix(year, monthIndex) {
  const firstDow = new Date(year, monthIndex, 1).getDay();
  const totalDays = new Date(year, monthIndex + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let day = 1; day <= totalDays; day++) cells.push(toIsoDate(year, monthIndex, day));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function dateRangePicker({
  container,
  startInput,
  endInput,
  startTrigger,
  endTrigger,
  getLabels = () => ({ start: 'Partida a partir de', end: 'Partida até', isRoundTrip: false }),
  onChange
}) {
  let open = false;
  let activeField = 'start';
  let pickedInSession = new Set();
  let hoverIso = '';
  let focusIso = '';
  const initialNow = new Date();
  let viewYear = initialNow.getFullYear();
  let viewMonth = initialNow.getMonth();

  const popover = document.createElement('div');
  popover.className = 'date-popover';
  popover.hidden = true;
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Selecionar datas da viagem');
  document.body.append(popover);

  function setViewToIso(iso) {
    const parsed = parseIsoDate(iso);
    if (parsed) {
      viewYear = parsed.year;
      viewMonth = parsed.month;
    } else {
      const now = new Date();
      viewYear = now.getFullYear();
      viewMonth = now.getMonth();
    }
  }

  function updateTriggers() {
    const sVal = startInput.value;
    const eVal = endInput.value;
    const sText = startTrigger.querySelector('.date-trigger-value');
    const eText = endTrigger.querySelector('.date-trigger-value');
    if (sText) {
      sText.textContent = sVal ? formatBrDate(sVal) : 'Selecionar data';
      sText.classList.toggle('is-placeholder', !sVal);
    }
    if (eText) {
      eText.textContent = eVal ? formatBrDate(eVal) : 'Selecionar data';
      eText.classList.toggle('is-placeholder', !eVal);
    }
    startTrigger.classList.toggle('is-active', open && activeField === 'start');
    endTrigger.classList.toggle('is-active', open && activeField === 'end');
    startTrigger.setAttribute('aria-expanded', String(open && activeField === 'start'));
    endTrigger.setAttribute('aria-expanded', String(open && activeField === 'end'));
  }

  function focusCurrentDate() {
    const button = [...popover.querySelectorAll('.date-day[data-iso]')]
      .find(day => day.dataset.iso === focusIso);
    button?.focus();
  }

  function close({ focusTrigger = false } = {}) {
    if (!open) return;
    open = false;
    hoverIso = '';
    popover.hidden = true;
    updateTriggers();
    if (focusTrigger) (activeField === 'end' ? endTrigger : startTrigger).focus();
  }

  function positionPopover() {
    if (!open || popover.hidden) return;
    const trigger = activeField === 'end' ? endTrigger : startTrigger;
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const gap = 8;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(410, viewportWidth - margin * 2);

    popover.style.width = `${width}px`;
    popover.style.maxHeight = `${viewportHeight - margin * 2}px`;
    const height = popover.getBoundingClientRect().height;
    const spaceBelow = viewportHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const overflows = popover.scrollHeight > height;
    let top;
    if (height <= spaceBelow) top = rect.bottom + gap;
    else if (height <= spaceAbove) top = rect.top - height - gap;
    else if (!overflows) top = (viewportHeight - height) / 2;
    else top = margin;

    const left = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin));
    popover.style.left = `${left}px`;
    popover.style.top = `${Math.max(margin, Math.min(top, viewportHeight - height - margin))}px`;
  }

  function openFor(which) {
    if (open && activeField === which) {
      close();
      return;
    }
    const wasOpen = open;
    activeField = which;
    open = true;
    hoverIso = '';
    if (!wasOpen) pickedInSession = new Set();
    const anchorIso = which === 'end' ? (endInput.value || startInput.value) : (startInput.value || endInput.value);
    setViewToIso(anchorIso);
    focusIso = anchorIso && anchorIso >= todayIso() ? anchorIso : todayIso();
    popover.hidden = false;
    render();
    updateTriggers();
    focusCurrentDate();
  }

  function stepMonth(delta) {
    const focusedNavLabel = document.activeElement?.classList?.contains('date-nav-btn')
      ? document.activeElement.getAttribute('aria-label')
      : '';
    const d = new Date(viewYear, viewMonth + delta, 1);
    viewYear = d.getFullYear();
    viewMonth = d.getMonth();
    render();
    if (focusedNavLabel) {
      [...popover.querySelectorAll('.date-nav-btn')]
        .find(button => button.getAttribute('aria-label') === focusedNavLabel)
        ?.focus();
    }
  }

  function selectDay(iso) {
    const result = applyDatePick(
      { startDate: startInput.value, endDate: endInput.value, activeField, pickedInSession },
      iso
    );
    startInput.value = result.startDate;
    endInput.value = result.endDate;
    activeField = result.activeField;
    pickedInSession = result.pickedInSession;
    hoverIso = '';
    onChange?.({ startDate: result.startDate, endDate: result.endDate });
    const nextAnchor = activeField === 'end' ? (result.endDate || result.startDate) : (result.startDate || result.endDate);
    if (nextAnchor) {
      setViewToIso(nextAnchor);
      focusIso = nextAnchor;
    }
    render();
    updateTriggers();
    focusCurrentDate();
  }

  function rangeState() {
    const s = startInput.value;
    const e = endInput.value;
    if (s && e && s <= e) return { start: s, end: e, preview: false };
    if (activeField === 'end' && s && hoverIso && hoverIso >= s) return { start: s, end: hoverIso, preview: true };
    if (activeField === 'start' && e && hoverIso && hoverIso <= e) return { start: hoverIso, end: e, preview: true };
    return { start: '', end: '', preview: false };
  }

  function applyDayRangeClasses(btn, iso, rs, sVal, eVal) {
    const isStart = iso === sVal;
    const isEnd = iso === eVal;
    const hasSpan = Boolean(rs.start && rs.end && rs.end > rs.start);
    const inRange = Boolean(hasSpan && iso > rs.start && iso < rs.end);
    btn.classList.toggle('is-start', isStart);
    btn.classList.toggle('is-end', isEnd);
    btn.classList.toggle('is-range-start', hasSpan && iso === rs.start);
    btn.classList.toggle('is-range-end', hasSpan && iso === rs.end);
    btn.classList.toggle('is-in-range', inRange && !rs.preview);
    btn.classList.toggle('is-preview-range', inRange && rs.preview);
    btn.classList.toggle('is-preview-end', hasSpan && rs.preview && iso === rs.end && !isEnd);
    btn.classList.toggle('is-preview-start', hasSpan && rs.preview && iso === rs.start && !isStart);
  }

  function updateHoverStyles() {
    const rs = rangeState();
    const sVal = startInput.value;
    const eVal = endInput.value;
    popover.querySelectorAll('.date-day[data-iso]').forEach(btn => {
      applyDayRangeClasses(btn, btn.dataset.iso, rs, sVal, eVal);
    });
  }

  function rangeSummaryText(labels, sVal, eVal) {
    if (!sVal || !eVal || eVal < sVal) {
      return activeField === 'start'
        ? `Selecione: ${labels.start.toLowerCase()}`
        : `Agora selecione: ${labels.end.toLowerCase()}`;
    }
    const diff = diffDaysIso(sVal, eVal);
    if (diff === 0) return labels.isRoundTrip ? 'A volta deve ser posterior à ida' : `Data única · ${formatBrDate(sVal)}`;
    const arrow = labels.isRoundTrip ? '⇄' : '→';
    const count = labels.isRoundTrip ? diff : diff + 1;
    const unit = count === 1 ? 'dia' : 'dias';
    return `${formatShortBrDate(sVal)} ${arrow} ${formatShortBrDate(eVal)} · ${count} ${unit}`;
  }

  function render() {
    const labels = getLabels();
    const today = todayIso();
    const sVal = startInput.value;
    const eVal = endInput.value;
    const readyToConfirm = Boolean(sVal && eVal && (labels.isRoundTrip ? eVal > sVal : eVal >= sVal));
    const rs = rangeState();
    const cells = monthMatrix(viewYear, viewMonth);
    const visibleFocus = cells.find(iso => iso === focusIso && iso >= today) ||
      cells.find(iso => iso && iso >= today);
    if (visibleFocus) focusIso = visibleFocus;

    popover.replaceChildren();

    const steps = document.createElement('div');
    steps.className = 'date-popover-steps';
    for (const [key, label, value] of [['start', labels.start, sVal], ['end', labels.end, eVal]]) {
      const stepBtn = document.createElement('button');
      stepBtn.type = 'button';
      stepBtn.className = 'date-step-btn' + (activeField === key ? ' is-current' : '');
      stepBtn.dataset.field = key;
      const cap = document.createElement('span');
      cap.textContent = label;
      const val = document.createElement('strong');
      val.textContent = value ? formatBrDate(value) : 'Escolher';
      stepBtn.append(cap, val);
      stepBtn.addEventListener('click', () => {
        activeField = key;
        const targetIso = key === 'end' ? (endInput.value || startInput.value) : (startInput.value || endInput.value);
        if (targetIso) setViewToIso(targetIso);
        render();
        updateTriggers();
        [...popover.querySelectorAll('.date-step-btn')]
          .find(button => button.dataset.field === key)
          ?.focus();
      });
      steps.append(stepBtn);
    }

    const presets = document.createElement('div');
    presets.className = 'date-popover-presets';
    for (const [id, text] of [['weekend', 'Fim de semana'], ['nextHoliday', 'Próximo feriado'], ['plus7', '+7 dias'], ['plus15', '+15 dias'], ['nextMonth', 'Próximo mês']]) {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'date-preset-btn';
      pBtn.textContent = text;
      pBtn.addEventListener('click', () => {
        const next = computePresetRange(id, { startDate: startInput.value, isRoundTrip: Boolean(labels.isRoundTrip) });
        if (!next) return;
        startInput.value = next.startDate;
        endInput.value = next.endDate;
        activeField = 'end';
        pickedInSession = new Set(['start', 'end']);
        hoverIso = '';
        focusIso = next.startDate;
        onChange?.({ startDate: next.startDate, endDate: next.endDate });
        setViewToIso(next.startDate);
        render();
        updateTriggers();
        focusCurrentDate();
      });
      presets.append(pBtn);
    }

    const nav = document.createElement('div');
    nav.className = 'date-popover-nav';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'plain date-nav-btn';
    prevBtn.textContent = '‹';
    prevBtn.setAttribute('aria-label', 'Mês anterior');
    prevBtn.addEventListener('click', () => stepMonth(-1));

    const monthTitle = document.createElement('strong');
    monthTitle.className = 'date-month-title';
    monthTitle.setAttribute('aria-live', 'polite');
    monthTitle.textContent = `${MONTHS[viewMonth]} de ${viewYear}`;

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'plain date-nav-btn';
    nextBtn.textContent = '›';
    nextBtn.setAttribute('aria-label', 'Próximo mês');
    nextBtn.addEventListener('click', () => stepMonth(1));
    nav.append(prevBtn, monthTitle, nextBtn);

    const weekdaysRow = document.createElement('div');
    weekdaysRow.className = 'date-weekdays';
    for (const wd of WEEKDAYS) {
      const sp = document.createElement('span');
      sp.textContent = wd;
      weekdaysRow.append(sp);
    }

    const grid = document.createElement('div');
    grid.className = 'date-grid';
    grid.addEventListener('mouseleave', () => {
      if (!hoverIso) return;
      hoverIso = '';
      updateHoverStyles();
    });
    for (const iso of cells) {
      if (!iso) {
        const blank = document.createElement('span');
        blank.className = 'date-day-empty';
        grid.append(blank);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'date-day';
      btn.dataset.iso = iso;
      btn.tabIndex = iso === focusIso ? 0 : -1;
      btn.textContent = String(Number(iso.slice(-2)));
      const isPast = iso < today;
      const hName = holidayName(iso);
      if (isPast) btn.disabled = true;
      if (iso === today) {
        btn.classList.add('is-today');
        btn.setAttribute('aria-current', 'date');
      }
      if (hName) {
        btn.classList.add('is-holiday');
        btn.title = `${formatBrDate(iso)} — ${hName}`;
      }
      applyDayRangeClasses(btn, iso, rs, sVal, eVal);
      btn.setAttribute('aria-label', hName ? `${formatBrDate(iso)}, feriado: ${hName}` : formatBrDate(iso));
      btn.setAttribute('aria-pressed', String(iso === sVal || iso === eVal));
      btn.addEventListener('click', () => selectDay(iso));
      btn.addEventListener('mouseenter', () => {
        if (isPast) return;
        hoverIso = iso;
        updateHoverStyles();
      });
      grid.append(btn);
    }

    const foot = document.createElement('div');
    foot.className = 'date-popover-footer';
    const guide = document.createElement('span');
    guide.className = readyToConfirm ? 'date-range-summary' : 'hint';
    guide.setAttribute('aria-live', 'polite');
    guide.textContent = rangeSummaryText(labels, sVal, eVal);

    const actions = document.createElement('div');
    actions.className = 'date-popover-actions';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'plain date-close-btn';
    closeBtn.textContent = 'Fechar';
    closeBtn.addEventListener('click', () => close({ focusTrigger: true }));

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'date-ok-btn';
    okBtn.textContent = 'OK';
    okBtn.disabled = !readyToConfirm;
    okBtn.addEventListener('click', () => close({ focusTrigger: true }));

    actions.append(closeBtn, okBtn);
    foot.append(guide, actions);

    const monthHolidays = [...brazilHolidaysForYear(viewYear).entries()]
      .filter(([iso]) => Number(iso.slice(5, 7)) === viewMonth + 1);
    if (monthHolidays.length) {
      const holStrip = document.createElement('div');
      holStrip.className = 'date-holiday-strip';
      holStrip.textContent = 'Feriados: ' + monthHolidays.map(([iso, name]) => `${formatShortBrDate(iso)} ${name}`).join(' · ');
      popover.append(steps, presets, nav, weekdaysRow, grid, holStrip, foot);
    } else {
      popover.append(steps, presets, nav, weekdaysRow, grid, foot);
    }
    positionPopover();
  }

  popover.addEventListener('keydown', event => {
    const day = event.target.closest?.('.date-day[data-iso]');
    if (!day) return;
    const target = calendarDateForKey(day.dataset.iso, event.key);
    if (!target) return;
    event.preventDefault();
    focusIso = target < todayIso() ? todayIso() : target;
    setViewToIso(focusIso);
    render();
    updateTriggers();
    focusCurrentDate();
  });

  startTrigger.addEventListener('click', () => openFor('start'));
  endTrigger.addEventListener('click', () => openFor('end'));

  document.addEventListener('pointerdown', event => {
    if (!open) return;
    const target = event.target;
    if (popover.contains(target) || startTrigger.contains(target) || endTrigger.contains(target)) return;
    close();
  });

  document.addEventListener('keydown', event => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      close({ focusTrigger: true });
    }
  });
  window.addEventListener('resize', positionPopover);
  window.addEventListener('scroll', positionPopover, true);

  updateTriggers();

  return {
    sync() {
      updateTriggers();
      if (open) render();
    },
    open(which = 'start') {
      if (!open) openFor(which);
      else {
        activeField = which;
        const targetIso = which === 'end' ? (endInput.value || startInput.value) : (startInput.value || endInput.value);
        if (targetIso) setViewToIso(targetIso);
        focusIso = targetIso && targetIso >= todayIso() ? targetIso : todayIso();
        render();
        updateTriggers();
        focusCurrentDate();
      }
    },
    close() {
      close();
    }
  };
}
