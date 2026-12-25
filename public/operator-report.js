(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('liveReport');
  const form = byId('reportFilters');
  const status = byId('reportStatus');
  const results = byId('reportResults');
  const prev = byId('reportPrev');
  const next = byId('reportNext');
  const sources = new Map(Array.from(form.elements.source.options, option => [option.value, option.textContent]));
  const numbers = new Intl.NumberFormat('zh-CN');
  const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', hour12: false });
  const token = new URLSearchParams(location.search).get('token') || savedToken();
  let filters, page = 1, request;

  function savedToken() {
    try { return sessionStorage.getItem('hanabi-live-token') || ''; }
    catch { return ''; }
  }

  function label(row) {
    const fallback = { operator: '操作台', warmup: '系统', countdown: '系统', simulation: '模拟观众' };
    const name = row.viewer || fallback[row.source] || (row.actor ? '观众' : '匿名观众');
    return row.actor ? `${name} · ${row.actor}` : name;
  }

  function rows(id, data, columns, empty, countFrom = columns) {
    const body = byId(id);
    if (!data.length) {
      const row = document.createElement('tr');
      const cell = row.insertCell();
      cell.colSpan = columns;
      cell.textContent = empty;
      body.replaceChildren(row);
      return;
    }
    body.replaceChildren(...data.map(values => {
      const row = document.createElement('tr');
      values.forEach((value, index) => {
        const cell = row.insertCell();
        cell.textContent = value;
        if (index >= countFrom) cell.className = 'report-count';
      });
      return row;
    }));
  }

  function readFilters() {
    const { from, to, room, source, viewer } = Object.fromEntries(new FormData(form));
    return new URLSearchParams({ from: String(Date.parse(from)), room, source, viewer,
      ...(to ? { to: String(Date.parse(to)) } : {}) });
  }

  async function load(wantedPage) {
    request?.abort();
    const current = request = new AbortController();
    const query = new URLSearchParams(filters);
    query.set('page', wantedPage);
    status.classList.remove('report-warning');
    status.textContent = '正在读取直播记录…';
    prev.disabled = next.disabled = true;
    try {
      const response = await fetch(`/api/live/analytics?${query}`, {
        headers: token ? { 'x-live-token': token } : {}, signal: AbortSignal.any([current.signal, AbortSignal.timeout(10000)]),
      });
      const data = await response.json();
      if (current.signal.aborted) return;
      if (response.status === 401) throw new Error('请使用带访问令牌的操作台地址。');
      if (!response.ok) throw new Error(data.reason || '报表读取失败。');
      const { summary, effects, viewers, records, pages, recordingErrorAt } = data;
      byId('reportTriggered').textContent = numbers.format(summary.triggered);
      byId('reportPlayed').textContent = numbers.format(summary.played);
      byId('reportViewerCount').textContent = numbers.format(summary.viewers);
      rows('reportEffects', effects.map(row => [row.effect, numbers.format(row.triggered), numbers.format(row.played)]), 3, '暂无效果记录', 1);
      rows('reportViewers', viewers.map(row => [label(row), numbers.format(row.triggered), numbers.format(row.played)]), 3, '暂无可识别的观众', 1);
      rows('reportRecords', records.map(row => [time.format(row.at), row.effect, sources.get(row.source) || row.source,
        label(row), row.room || '本机', row.detail || '—', row.playedAt ? '已播放' : '未确认播放']), 7, '所选条件下没有记录');
      page = data.page;
      byId('reportPage').textContent = `${numbers.format(page)} / ${numbers.format(pages)} 页`;
      prev.disabled = page <= 1;
      next.disabled = page >= pages;
      results.hidden = false;
      status.classList.toggle('report-warning', Boolean(recordingErrorAt));
      status.textContent = recordingErrorAt ? `${time.format(recordingErrorAt)} 记录库曾写入失败，数据可能有缺失。` : '';
    } catch (error) {
      if (current.signal.aborted) return;
      results.hidden = true;
      status.classList.add('report-warning');
      status.textContent = error.name === 'TimeoutError' || error instanceof TypeError ? '暂时无法读取报表，请重试。' : error.message;
    }
  }

  byId('openReport').onclick = () => {
    if (!form.elements.from.value) {
      const start = new Date(Date.now() - 86400_000);
      form.elements.from.value = new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
    dialog.showModal();
    form.requestSubmit();
  };
  dialog.addEventListener('close', () => request?.abort());
  form.addEventListener('submit', event => {
    event.preventDefault();
    filters = readFilters();
    void load(1);
  });
  prev.onclick = () => void load(page - 1);
  next.onclick = () => void load(page + 1);
})();
