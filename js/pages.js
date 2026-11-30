/**
 * Dukaan Dost — Modular Page Renderers (Customers, Suppliers, Expenses, Analytics Charts,
 * Transaction History with SQL WHERE/DELETE, Language Settings, Voice Settings, DB Admin, Auth).
 */
(function (global) {
  'use strict';

  function esc(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderSvgTrendChart(container, trend) {
    if (!container) return;
    if (!trend || !trend.length) {
      container.innerHTML = '<p class="muted">No multi-day trend data yet.</p>';
      return;
    }
    const maxVal = Math.max(100, ...trend.map(function (d) { return Math.max(d.sales || 0, d.expenses || 0); }));
    const barW = 28;
    const gap = 22;
    const width = Math.max(300, trend.length * (barW + gap) + 30);
    const height = 160;

    let bars = '';
    trend.forEach(function (d, idx) {
      const x = 18 + idx * (barW + gap);
      const sH = Math.round(((d.sales || 0) / maxVal) * 105);
      const eH = Math.round(((d.expenses || 0) / maxVal) * 105);
      const label = String(d.day || '').slice(5);
      bars += '<g>' +
        '<rect x="' + x + '" y="' + (122 - sH) + '" width="13" height="' + Math.max(2, sH) + '" rx="3" fill="#0f6b4e"></rect>' +
        '<rect x="' + (x + 15) + '" y="' + (122 - eH) + '" width="13" height="' + Math.max(2, eH) + '" rx="3" fill="#d95d24"></rect>' +
        '<text x="' + (x + 14) + '" y="142" text-anchor="middle" font-size="10" fill="#536159">' + esc(label) + '</text>' +
        '<text x="' + (x + 14) + '" y="' + Math.max(12, 118 - sH) + '" text-anchor="middle" font-size="9" font-weight="700" fill="#0a4e38">₹' + Math.round(d.sales || 0) + '</text>' +
        '</g>';
    });

    container.innerHTML =
      '<div class="chart-legend"><span><i class="dot-green"></i> Sales</span><span><i class="dot-orange"></i> Expenses</span></div>' +
      '<svg viewBox="0 0 ' + width + ' ' + height + '" class="trend-svg" role="img" aria-label="Sales and Expenses Chart">' +
      '<line x1="10" y1="122" x2="' + (width - 10) + '" y2="122" stroke="#dfd6c7" stroke-width="1.5"></line>' +
      bars +
      '</svg>';
  }

  function renderAnalyticsPage(data, app) {
    const s = data.summary;
    const lang = global.DukaanAPI.getSettings().language;
    const t = function (k) { return global.DukaanLanguages.getUiText(lang, k); };
    const grid = document.getElementById('analyticsKpiGrid');
    const diffSign = s.sales_diff_vs_yesterday >= 0 ? '+' : '-';
    grid.innerHTML =
      '<div class="kpi-card"><div class="kpi-label">' + esc(t('kpiSalesToday')) + '</div><div class="kpi-value">₹' + Math.round(s.total_sales) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(t('kpiNetProfit')) + '</div><div class="kpi-value tag-paid">₹' + Math.round(s.net_profit_today) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(t('kpiVsYesterday')) + '</div><div class="kpi-value">' + diffSign + '₹' + Math.abs(Math.round(s.sales_diff_vs_yesterday)) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(t('kpiCollectedToday')) + '</div><div class="kpi-value">₹' + Math.round(s.collected_today) + '</div></div>';

    renderSvgTrendChart(document.getElementById('analyticsChartBox'), data.daily_trend);

    const perfEl = document.getElementById('analyticsTopProducts');
    perfEl.innerHTML = data.top_products.length
      ? data.top_products.map(function (p) {
        return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(p.name) + '</span>' +
          '<span class="record-sub">' + p.total_qty + ' ' + esc(p.unit) + ' sold today</span></div>' +
          '<span class="amount-tag tag-paid">₹' + Math.round(p.total_revenue) + '</span></li>';
      }).join('')
      : '<li class="record-item"><span class="muted">No product sales today yet.</span></li>';

    const expEl = document.getElementById('analyticsExpenseReport');
    expEl.innerHTML = data.expenses.slice(0, 6).map(function (e) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(e.note) + '</span>' +
        '<span class="record-sub">' + esc(e.expense_date) + ' • ' + esc(e.category) + '</span></div>' +
        '<span class="amount-tag tag-udhaar">₹' + Math.round(e.amount) + '</span></li>';
    }).join('');
  }

  async function renderTransactionsPage(app) {
    const filterType = document.getElementById('txFilterType').value;
    const filterCust = document.getElementById('txFilterCustomer').value.trim();
    const filterOrder = document.getElementById('txFilterOrder').value;
    const listEl = document.getElementById('txHistoryList');

    try {
      const qs = new URLSearchParams();
      if (filterType) qs.set('tx_type', filterType);
      if (filterCust) qs.set('customer', filterCust);
      if (filterOrder) qs.set('order_by', filterOrder);

      const res = await global.DukaanAPI.request('/api/transactions?' + qs.toString(), { method: 'GET' });
      const user = global.DukaanAPI.getUser();
      if (!res.transactions.length) {
        listEl.innerHTML = '<li class="record-item"><span class="muted">No matching transactions found.</span></li>';
        return;
      }
      listEl.innerHTML = res.transactions.map(function (t) {
        const canDel = Boolean(user && (t.source_table === 'sales' || t.source_table === 'expenses'));
        return '<li class="record-item">' +
          '<div class="record-main">' +
          '<span class="record-title">' + esc(t.title) + '</span>' +
          '<span class="record-sub">' + esc(t.tx_date + ' • ' + t.tx_type.toUpperCase() + ' • ' + (t.party || 'Walk-in') + ' (' + t.mode + ')') + '</span>' +
          '</div>' +
          '<div class="record-right">' +
          '<span class="amount-tag">₹' + Math.round(t.amount) + '</span>' +
          (canDel ? '<button type="button" class="small-action-btn danger-outline" data-del-table="' + esc(t.source_table) + '" data-del-id="' + esc(t.id) + '" data-del-title="' + esc(t.title) + '">Delete</button>' : '') +
          '</div></li>';
      }).join('');

      listEl.querySelectorAll('[data-del-id]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          const ok = global.confirm('Confirm DELETE of "' + btn.dataset.delTitle + '"? Stock and udhaar balances will be reversed and logged in Audit Log.');
          if (!ok) return;
          try {
            await global.DukaanAPI.request('/api/transactions/' + btn.dataset.delTable + '/' + btn.dataset.delId + '?confirm=true', { method: 'DELETE' });
            await app.refreshDashboard();
            renderTransactionsPage(app);
          } catch (err) {
            global.alert(err.message);
          }
        });
      });
    } catch (e) {
      listEl.innerHTML = '<li class="record-item"><span class="muted">Offline — connect to server to filter full SQL history.</span></li>';
    }
  }

  let langRegistryCache = null;

  async function renderLanguageSettingsPage(app) {
    const settings = global.DukaanAPI.getSettings();
    const listEl = document.getElementById('langSettingsGrid');
    const q = (document.getElementById('langSettingsSearch').value || '').toLowerCase().trim();
    const langs = global.DukaanLanguages.LANGUAGES.filter(function (l) {
      return !q || l.name.toLowerCase().includes(q) || l.nativeName.toLowerCase().includes(q);
    });

    if (!langRegistryCache) {
      try {
        const regRes = await global.DukaanAPI.request('/api/languages/capabilities', { method: 'GET' });
        langRegistryCache = {};
        (regRes.languages || []).forEach(function (item) {
          langRegistryCache[item.code] = item;
        });
      } catch (e) {
        langRegistryCache = {};
      }
    }

    listEl.innerHTML = langs.map(function (l) {
      const caps = global.DukaanVoice.getProviderCapabilities(l.code);
      const reg = langRegistryCache[l.code] || {};
      const badge = caps.asrSupported ? '🎙️ STT Supported' : '⌨️ Text Input Only';
      const ttsTag = caps.ttsExactVoice
        ? '🔊 Browser + Server Voice'
        : (reg.tts_mode === 'native_system_voice' ? '🔊 Server Native Voice' : '🔊 Server Audio Synth');
      const aiTag = '🧠 ' + (reg.ai_provider || 'Gemini + Backend');
      const trTag = '🌐 ' + (reg.translation_provider || 'Structured + Gemini');
      const regVoice = reg.tested_language_and_voice ? ('Tested: ' + reg.tested_language_and_voice) : '';
      return '<button type="button" class="lang-card' + (l.code === settings.language ? ' active' : '') + '" data-set-lang="' + esc(l.code) + '">' +
        '<div class="lang-card-top"><strong>' + esc(l.nativeName) + '</strong><span>' + esc(l.name) + (l.rtl ? ' • RTL' : '') + '</span></div>' +
        '<div class="lang-card-caps"><span>' + badge + '</span><span>' + ttsTag + '</span><span>' + esc(aiTag) + '</span><span>' + esc(trTag) + '</span></div>' +
        (regVoice ? '<div class="muted" style="font-size:0.75rem;margin-top:4px">' + esc(regVoice) + '</div>' : '') +
        '</button>';
    }).join('');

    listEl.querySelectorAll('[data-set-lang]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        app.setLanguage(btn.dataset.setLang);
        renderLanguageSettingsPage(app);
      });
    });
  }

  async function renderVoiceSettingsPage(app) {
    const settings = global.DukaanAPI.getSettings();
    document.getElementById('voiceSpeedSelect').value = String(settings.voiceSpeed);
    document.getElementById('voiceAutoReadChk').checked = Boolean(settings.autoReadConfirmations);
    document.getElementById('voiceHighlightChk').checked = Boolean(settings.highlightWords);

    const nanoBox = document.getElementById('nanoStatusBox');
    if (nanoBox && global.DukaanHybridAI) {
      const nano = await global.DukaanHybridAI.detectCapabilities();
      nanoBox.innerHTML =
        '<h3>Hybrid AI Engine Status</h3>' +
        '<p><strong>Environment:</strong> ' + esc(nano.environment) + ' &nbsp;|&nbsp; <strong>Status:</strong> ' + esc(nano.status.toUpperCase()) + ' &nbsp;|&nbsp; <strong>Active Engine:</strong> ' + esc(nano.provider) + '</p>' +
        '<p class="muted">' + esc(nano.detail) + '</p>' +
        (nano.status === 'downloadable'
          ? '<button type="button" class="primary-btn" id="downloadNanoBtn">⬇ Download Gemini Nano On-Device Model</button>'
          : '');
      const dlBtn = document.getElementById('downloadNanoBtn');
      if (dlBtn) {
        dlBtn.addEventListener('click', async function () {
          dlBtn.disabled = true;
          dlBtn.textContent = 'Downloading…';
          await global.DukaanHybridAI.downloadNanoModel();
          renderVoiceSettingsPage(app);
        });
      }
    }

    const hist = await global.DukaanIDB.getVoiceHistory();
    const histEl = document.getElementById('voiceHistoryList');
    if (!hist.length) {
      histEl.innerHTML = '<li class="record-item"><span class="muted">No cached voice responses yet.</span></li>';
      return;
    }
    histEl.innerHTML = hist.map(function (entry) {
      const timeStr = new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return '<li class="record-item">' +
        '<div class="record-main"><span class="record-title">' + esc(entry.text) + '</span>' +
        '<span class="record-sub">' + esc(entry.kind.toUpperCase() + ' • ' + entry.langCode + ' • ' + timeStr) + '</span></div>' +
        '<button type="button" class="small-action-btn" data-replay-id="' + esc(entry.id) + '">🔊 Replay</button>' +
        '</li>';
    }).join('');

    histEl.querySelectorAll('[data-replay-id]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const found = hist.find(function (h) { return h.id === btn.dataset.replayId; });
        if (found) {
          global.DukaanVoice.replayExactEntry(found, global.DukaanAPI.getSettings().voiceSpeed);
        }
      });
    });
  }

  async function renderDbAdminPage() {
    const user = global.DukaanAPI.getUser();
    const statusEl = document.getElementById('dbAdminStatus');
    const schemaEl = document.getElementById('dbSchemaList');
    const auditEl = document.getElementById('dbAuditList');
    const voiceCard = document.getElementById('adminDiagVoiceCard');
    const dbCard = document.getElementById('adminDiagDbCard');
    const errList = document.getElementById('adminDiagErrorList');

    if (!user || user.role !== 'admin') {
      statusEl.textContent = 'Sign in as Administrator (username: admin / admin123) on the Account page to view diagnostics, schema migrations & audit logs.';
      if (voiceCard) voiceCard.textContent = 'Admin sign-in required to view voice diagnostics.';
      if (dbCard) dbCard.textContent = '';
      if (errList) errList.innerHTML = '';
      schemaEl.innerHTML = '';
      auditEl.innerHTML = '';
      return;
    }
    statusEl.textContent = 'Connected as Admin (' + user.username + '). Parameterized SQL + Audit & Diagnostics active.';
    try {
      const [schemaRes, auditRes, diagRes] = await Promise.all([
        global.DukaanAPI.request('/api/admin/schema', { method: 'GET' }),
        global.DukaanAPI.request('/api/admin/audit', { method: 'GET' }),
        global.DukaanAPI.request('/api/admin/diagnostics', { method: 'GET' })
      ]);

      const vSess = global.DukaanVoiceSession ? global.DukaanVoiceSession.getDiagnostics() : {};
      if (voiceCard) {
        voiceCard.innerHTML =
          '<strong>VOICE STATUS:</strong> ' +
          'Selected Lang: <code>' + esc(vSess.selected_language || 'en-IN') + '</code> • ' +
          'STT: <code>' + esc(vSess.speech_rec_status || 'unknown') + '</code> • ' +
          'AI Gen: <code>' + esc(vSess.ai_status || 'ready') + '</code> • ' +
          'TTS: <code>' + esc(vSess.tts_status || 'ready') + '</code> • ' +
          'Active Voice: <code>' + esc(vSess.active_voice || 'none') + '</code> • ' +
          'Playback: <code>' + esc(vSess.playback_status || 'idle') + '</code>';
      }
      if (dbCard && diagRes && diagRes.database_status) {
        const d = diagRes.database_status;
        const ai = diagRes.ai_status || {};
        dbCard.innerHTML =
          '<strong>DATABASE STATUS:</strong> ' +
          'DB: <code>' + (d.connected ? 'connected' : 'ERROR') + '</code> • ' +
          'Products Fetch: <code>' + esc(d.product_fetching) + ' (' + esc(d.active_products_count) + ')</code> • ' +
          'Sales Fetch: <code>' + esc(d.sales_fetching) + ' (' + esc(d.sales_records_count) + ')</code> • ' +
          'Customers Fetch: <code>' + esc(d.customer_fetching) + ' (' + esc(d.customers_count) + ')</code> • ' +
          'Last Sync: <code>' + esc(vSess.last_successful_sync || d.last_successful_sync || '-') + '</code> • ' +
          'Cloud Gemini Key: <code>' + (ai.gemini_cloud_configured ? 'configured' : 'not set') + '</code>';
      }
      if (errList) {
        const combined = []
          .concat(vSess.recent_client_errors || [])
          .concat((diagRes && diagRes.error_logs) || [])
          .slice(0, 25);
        errList.innerHTML = combined.length
          ? combined.map(function (e) {
            return '<li class="record-item"><div class="record-main"><span class="record-title">[' + esc(e.error_category) + '] ' + esc(e.endpoint) + ' (HTTP ' + esc(e.http_status) + ')</span>' +
              '<span class="record-sub">' + esc((e.timestamp || '') + ' • Req: ' + (e.request_id || '-') + ' • Lang: ' + (e.language || '-') + ' • ' + (e.recovery_status || '')) + '</span></div></li>';
          }).join('')
          : '<li class="record-item"><span class="muted">No voice or database errors logged.</span></li>';
      }

      schemaEl.innerHTML = Object.keys(schemaRes.tables).map(function (t) {
        const info = schemaRes.tables[t];
        const colNames = info.columns.map(function (c) { return c.name + ' (' + c.type + ')'; }).join(', ');
        return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(t) + ' (' + info.row_count + ' rows)</span>' +
          '<span class="record-sub">' + esc(colNames) + '</span></div></li>';
      }).join('');

      auditEl.innerHTML = auditRes.audit_log.slice(0, 20).map(function (a) {
        return '<li class="record-item"><div class="record-main"><span class="record-title">[' + esc(a.operation) + '] ' + esc(a.table_name) + '</span>' +
          '<span class="record-sub">' + esc(a.sql_summary + ' • by ' + a.username) + '</span></div></li>';
      }).join('');
    } catch (e) {
      statusEl.textContent = 'Error loading admin diagnostics: ' + e.message;
    }
  }

  function renderAuthPage(app) {
    const user = global.DukaanAPI.getUser();
    const box = document.getElementById('authCurrentBox');
    if (user) {
      box.innerHTML = '<strong>Signed in:</strong> ' + esc(user.full_name) + ' (' + esc(user.username) + ' • Role: ' + esc(user.role.toUpperCase()) + ') — Shop: ' + esc(user.shop_name) +
        ' <button type="button" class="small-action-btn" id="logoutBtn">Sign Out</button>';
      document.getElementById('logoutBtn').addEventListener('click', function () {
        global.DukaanAPI.setSession('', null);
        renderAuthPage(app);
        app.updateAuthBadge();
      });
    } else {
      box.innerHTML = '<span class="muted">Not signed in. Demo credentials: <code>shopkeeper / dukaan123</code> or Admin: <code>admin / admin123</code>.</span>';
    }
  }

  global.DukaanPages = {
    esc: esc,
    renderAnalyticsPage: renderAnalyticsPage,
    renderTransactionsPage: renderTransactionsPage,
    renderLanguageSettingsPage: renderLanguageSettingsPage,
    renderVoiceSettingsPage: renderVoiceSettingsPage,
    renderDbAdminPage: renderDbAdminPage,
    renderAuthPage: renderAuthPage
  };
})(window);
