/**
 * Dukaan Dost — Full-Stack App Controller
 * Connects Voice-to-Voice AI, SQL Backend Pipeline, IndexedDB Offline Queue,
 * Deterministic Voice Replay with Word Highlighting, RTL Support, and all 15 Pages.
 */
(function (global) {
  'use strict';

  const Langs = global.DukaanLanguages;
  const Voice = global.DukaanVoice;
  const API = global.DukaanAPI;
  const IDB = global.DukaanIDB;
  const Pages = global.DukaanPages;

  let dashboardData = null;
  let pendingState = null; // { stage: 'clarify' | 'confirm', missingField?: string, structured_json: object, sql_preview?: string, editOpen?: boolean }
  let lastSavedAction = null;
  let isListening = false;
  let currentView = 'dashboard';
  let currentAssistantWords = [];
  let lastFailedAudioEntry = null;

  const el = {};

  function cacheElements() {
    el.appTitle = document.getElementById('appTitle');
    el.taglineText = document.getElementById('taglineText');
    el.connBadge = document.getElementById('connBadge');
    el.pendingSyncBadge = document.getElementById('pendingSyncBadge');
    el.syncBanner = document.getElementById('syncBanner');
    el.syncBannerText = document.getElementById('syncBannerText');
    el.syncNowBtn = document.getElementById('syncNowBtn');

    el.globalReplayBtn = document.getElementById('globalReplayBtn');
    el.globalReplayLabel = document.getElementById('globalReplayLabel');
    el.currentLangLabel = document.getElementById('currentLangLabel');
    el.topUserLabel = document.getElementById('topUserLabel');

    el.navTabs = document.querySelectorAll('.nav-tab');
    el.views = document.querySelectorAll('.view');

    el.providerWarning = document.getElementById('providerWarning');
    el.assistantText = document.getElementById('assistantText');
    el.audioLoadingNote = document.getElementById('audioLoadingNote');
    el.audioErrorNote = document.getElementById('audioErrorNote');
    el.audioErrorMsg = document.getElementById('audioErrorMsg');
    el.audioRetryBtn = document.getElementById('audioRetryBtn');
    el.sqlPreviewChip = document.getElementById('sqlPreviewChip');
    el.replayBtn = document.getElementById('replayBtn');
    el.playBtn = document.getElementById('playBtn');
    el.replayInLangBtn = document.getElementById('replayInLangBtn');
    el.pauseResumeBtn = document.getElementById('pauseResumeBtn');
    el.stopBtn = document.getElementById('stopBtn');
    el.dashSpeedSelect = document.getElementById('dashSpeedSelect');
    el.aiEngineBadge = document.getElementById('aiEngineBadge');
    el.interactivePanel = document.getElementById('interactivePanel');
    el.micBtn = document.getElementById('micBtn');
    el.micLabel = document.getElementById('micLabel');
    el.liveTranscript = document.getElementById('liveTranscript');
    el.textCommandForm = document.getElementById('textCommandForm');
    el.textCommandInput = document.getElementById('textCommandInput');
    el.sendTextBtn = document.getElementById('sendTextBtn');

    el.dashboardKpiGrid = document.getElementById('dashboardKpiGrid');
    el.dashLowStockList = document.getElementById('dashLowStockList');
    el.dashRecentList = document.getElementById('dashRecentList');
    el.dashSupplierDueList = document.getElementById('dashSupplierDueList');

    el.voicePageMicBtn = document.getElementById('voicePageMicBtn');
    el.voiceExampleChips = document.getElementById('voiceExampleChips');
    el.voicePageHistoryList = document.getElementById('voicePageHistoryList');

    el.quickSaleForm = document.getElementById('quickSaleForm');
    el.saleItemInput = document.getElementById('saleItemInput');
    el.saleQtyInput = document.getElementById('saleQtyInput');
    el.saleAmountInput = document.getElementById('saleAmountInput');
    el.saleModeInput = document.getElementById('saleModeInput');
    el.saleCustomerWrap = document.getElementById('saleCustomerWrap');
    el.saleCustomerInput = document.getElementById('saleCustomerInput');
    el.salesPageList = document.getElementById('salesPageList');

    el.manualAddItemForm = document.getElementById('manualAddItemForm');
    el.addItemNameInput = document.getElementById('addItemNameInput');
    el.addItemBrandInput = document.getElementById('addItemBrandInput');
    el.addItemCatSelect = document.getElementById('addItemCatSelect');
    el.addItemSupplierInput = document.getElementById('addItemSupplierInput');
    el.addItemDescInput = document.getElementById('addItemDescInput');
    el.addItemPurchInput = document.getElementById('addItemPurchInput');
    el.addItemSellInput = document.getElementById('addItemSellInput');
    el.addItemStockInput = document.getElementById('addItemStockInput');
    el.addItemUnitSelect = document.getElementById('addItemUnitSelect');
    el.addItemMinInput = document.getElementById('addItemMinInput');
    el.addItemBarcodeInput = document.getElementById('addItemBarcodeInput');
    el.addItemExpiryInput = document.getElementById('addItemExpiryInput');
    el.addItemImageInput = document.getElementById('addItemImageInput');
    el.inventorySearchInput = document.getElementById('inventorySearchInput');

    el.quickStockForm = document.getElementById('quickStockForm');
    el.stockItemInput = document.getElementById('stockItemInput');
    el.stockQtyInput = document.getElementById('stockQtyInput');
    el.stockSupplierInput = document.getElementById('stockSupplierInput');
    el.stockCostInput = document.getElementById('stockCostInput');
    el.inventoryList = document.getElementById('inventoryList');
    el.deliveryHistoryList = document.getElementById('deliveryHistoryList');

    el.addCustomerForm = document.getElementById('addCustomerForm');
    el.custNameInput = document.getElementById('custNameInput');
    el.custPhoneInput = document.getElementById('custPhoneInput');
    el.customerDirectoryList = document.getElementById('customerDirectoryList');

    el.udhaarTotalBadge = document.getElementById('udhaarTotalBadge');
    el.udhaarList = document.getElementById('udhaarList');
    el.customerPaymentsList = document.getElementById('customerPaymentsList');

    el.addSupplierForm = document.getElementById('addSupplierForm');
    el.supNameInput = document.getElementById('supNameInput');
    el.supPhoneInput = document.getElementById('supPhoneInput');
    el.supplierList = document.getElementById('supplierList');

    el.quickExpenseForm = document.getElementById('quickExpenseForm');
    el.expenseNoteInput = document.getElementById('expenseNoteInput');
    el.expenseAmountInput = document.getElementById('expenseAmountInput');
    el.expensesList = document.getElementById('expensesList');

    el.speakAnalyticsBtn = document.getElementById('speakAnalyticsBtn');
    el.speakSummaryBtn = document.getElementById('speakSummaryBtn');
    el.summaryKpiGrid = document.getElementById('summaryKpiGrid');
    el.summaryTopList = document.getElementById('summaryTopList');
    el.summaryLowList = document.getElementById('summaryLowList');

    el.inventoryDatalist = document.getElementById('inventoryDatalist');
    el.customerDatalist = document.getElementById('customerDatalist');
    el.supplierDatalist = document.getElementById('supplierDatalist');
  }

  function settings() {
    return API.getSettings();
  }

  function ui(key, vars) {
    return Langs.getUiText(settings().language, key, vars);
  }

  function renderHighlightedText(text, activeWordIdx) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    currentAssistantWords = words;
    el.assistantText.innerHTML = words.map(function (w, idx) {
      const cls = idx === activeWordIdx ? 'spoken-word active-word' : 'spoken-word';
      return '<span class="' + cls + '">' + Pages.esc(w) + '</span>';
    }).join(' ');
  }

  function setAudioError(msg, retryEntry) {
    lastFailedAudioEntry = retryEntry || null;
    if (!msg) {
      el.audioErrorNote.classList.add('hidden');
      if (el.audioRetryBtn) el.audioRetryBtn.classList.add('hidden');
      return;
    }
    if (el.audioErrorMsg) el.audioErrorMsg.textContent = msg;
    else el.audioErrorNote.textContent = msg;
    if (el.audioRetryBtn) el.audioRetryBtn.classList.toggle('hidden', !retryEntry);
    el.audioErrorNote.classList.remove('hidden');
  }

  async function showAssistantReply(text, opts) {
    const options = opts || {};
    const st = settings();
    renderHighlightedText(text, -1);

    if (options.sqlPreview) {
      el.sqlPreviewChip.textContent = 'SQL: ' + options.sqlPreview;
      el.sqlPreviewChip.classList.remove('hidden');
    } else {
      el.sqlPreviewChip.classList.add('hidden');
    }

    setAudioError('', null);
    const targetLang = options.langCode || st.language;
    if (options.noSpeak) {
      updateProviderCapabilityBanner();
      if (currentView === 'voice') renderVoicePageHistory();
      return;
    }
    const res = await Voice.speakResponse({
      text: text,
      langCode: targetLang,
      kind: options.kind || 'answer',
      speed: st.voiceSpeed,
      muted: st.voiceMuted,
      highlightWords: st.highlightWords,
      replayMeta: options.replayMeta || null,
      auto: options.auto !== false,
      force: Boolean(options.force),
      interrupt: Boolean(options.interrupt)
    });

    if (res && res.unavailable) {
      const langObj = Langs.getLanguage(targetLang);
      el.providerWarning.textContent = langObj.name + ' (' + langObj.nativeName + ') voice output unavailable on this device; displaying response text.';
      el.providerWarning.classList.remove('hidden');
    } else if (res && (res.reason === 'error' || res.reason === 'playback_blocked')) {
      setAudioError('Audio playback blocked or failed on this device. Tap Retry Audio or Play to hear voice.', res.entry);
    } else {
      updateProviderCapabilityBanner();
    }

    if (currentView === 'voice') renderVoicePageHistory();
  }

  function updateProviderCapabilityBanner() {
    const st = settings();
    const langObj = Langs.getLanguage(st.language);
    const caps = Voice.getProviderCapabilities(st.language);
    const msgs = [];
    if (!caps.hasSpeechRec) {
      msgs.push(langObj.nativeName + ': browser speech recognition unavailable — type below or tap Play for voice output.');
    } else if (!caps.asrSupported) {
      msgs.push(langObj.nativeName + ': type commands below (voice output & replay active).');
    }
    if (msgs.length) {
      el.providerWarning.textContent = msgs.join(' ');
      el.providerWarning.classList.remove('hidden');
    } else {
      el.providerWarning.classList.add('hidden');
    }
  }

  function applyLanguageChrome() {
    const st = settings();
    const langObj = Langs.getLanguage(st.language);
    document.documentElement.lang = st.language.split('-')[0];
    document.documentElement.dir = langObj.rtl ? 'rtl' : 'ltr';

    el.appTitle.textContent = ui('appName');
    el.taglineText.textContent = ui('tagline');
    el.currentLangLabel.textContent = langObj.nativeName;
    el.globalReplayLabel.textContent = ui('replayVoice');
    el.micLabel.textContent = isListening ? ui('listening') : ui('tapToSpeak');
    el.textCommandInput.placeholder = ui('typePlaceholder');
    el.sendTextBtn.textContent = ui('send');

    document.querySelectorAll('[data-ui]').forEach(function (node) {
      const k = node.getAttribute('data-ui');
      node.textContent = ui(k);
    });
    document.querySelectorAll('[data-ui-placeholder]').forEach(function (node) {
      const k = node.getAttribute('data-ui-placeholder');
      node.setAttribute('placeholder', ui(k));
    });
    if (el.syncNowBtn) el.syncNowBtn.textContent = ui('confirmSync');
    updateAuthBadge();

    updateProviderCapabilityBanner();
    renderVoiceExamples();
    if (dashboardData) {
      renderAllDataViews(dashboardData);
    }
    if (pendingState) {
      renderInteractivePanel();
    }
  }

  function setLanguage(code) {
    API.saveSettings({ language: code });
    if (global.DukaanVoiceSession) {
      global.DukaanVoiceSession.setSelectedLanguage(code);
    }
    applyLanguageChrome();
    showAssistantReply(ui('greeting'), { kind: 'answer', langCode: code, force: true, interrupt: true });
  }

  function switchView(viewName) {
    currentView = viewName;
    el.navTabs.forEach(function (t) { t.classList.toggle('active', t.dataset.view === viewName); });
    el.views.forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + viewName); });

    if (viewName === 'voice') renderVoicePageHistory();
    else if (viewName === 'inventory' && global.DukaanProductsUI) global.DukaanProductsUI.renderProductsCatalog(appRef);
    else if (viewName === 'add-product' && global.DukaanProductsUI) global.DukaanProductsUI.loadCategories().then(global.DukaanProductsUI.populateCategorySelects);
    else if (viewName === 'categories' && global.DukaanProductsUI) global.DukaanProductsUI.renderCategoriesPage(appRef);
    else if (viewName === 'stock-mgmt' && global.DukaanProductsUI) global.DukaanProductsUI.renderStockManagementPage(dashboardData);
    else if (viewName === 'product-analysis' && global.DukaanProductsUI) global.DukaanProductsUI.renderProductAnalysisPage();
    else if (viewName === 'alerts' && global.DukaanProductsUI) global.DukaanProductsUI.renderAlertsPage(appRef);
    else if (viewName === 'analytics' && dashboardData) Pages.renderAnalyticsPage(dashboardData, appRef);
    else if (viewName === 'transactions') Pages.renderTransactionsPage(appRef);
    else if (viewName === 'lang-settings') Pages.renderLanguageSettingsPage(appRef);
    else if (viewName === 'voice-settings') Pages.renderVoiceSettingsPage(appRef);
    else if (viewName === 'db-admin') Pages.renderDbAdminPage();
    else if (viewName === 'auth') Pages.renderAuthPage(appRef);
  }

  function updateAuthBadge() {
    const u = API.getUser();
    el.topUserLabel.textContent = u ? u.username : ui('signIn');
  }

  async function refreshSyncBanner() {
    const queue = await IDB.getPendingQueue();
    if (queue.length > 0) {
      el.pendingSyncBadge.textContent = queue.length + ' Pending Sync';
      el.pendingSyncBadge.classList.remove('hidden');
      el.syncBannerText.textContent = queue.length + ' offline transaction(s) waiting in IndexedDB queue.';
      el.syncBanner.classList.remove('hidden');
    } else {
      el.pendingSyncBadge.classList.add('hidden');
      el.syncBanner.classList.add('hidden');
    }
  }

  async function refreshDashboard() {
    const res = await API.fetchDashboard();
    if (res.online) {
      el.connBadge.classList.remove('is-offline');
      el.connBadge.textContent = '● ' + ui('offlineReady');
    } else {
      el.connBadge.classList.add('is-offline');
      el.connBadge.textContent = '● ' + ui('offlineMode');
    }
    if (res.data) {
      dashboardData = res.data;
      renderAllDataViews(res.data);
    } else if (!res.online && !res.offline && res.error) {
      showAssistantReply('Database API error: ' + res.error, { kind: 'error', force: false });
    }
    await refreshSyncBanner();
  }

  function renderInventoryList(products) {
    const esc = Pages.esc;
    const q = (el.inventorySearchInput ? el.inventorySearchInput.value : '').trim().toLowerCase();
    const filtered = (products || []).filter(function (p) {
      return !q || p.name.toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q);
    });
    if (!filtered.length) {
      el.inventoryList.innerHTML = '<li class="record-item"><span class="muted">No matching products found.</span></li>';
      return;
    }
    el.inventoryList.innerHTML = filtered.map(function (p) {
      const low = p.current_stock <= p.min_stock;
      const thumb = p.image_data ? '<img src="' + esc(p.image_data) + '" alt="" style="width:36px;height:36px;border-radius:8px;object-fit:cover;">' : '';
      const bar = p.barcode ? ' • #' + p.barcode : '';
      return '<li class="record-item"><div class="record-main" style="flex-direction:row;align-items:center;gap:8px;">' + thumb +
        '<div style="display:flex;flex-direction:column;"><span class="record-title">' + esc(p.name) + (low ? ' ⚠️' : '') + '</span>' +
        '<span class="record-sub">' + esc(p.category + ' • Buy ₹' + p.purchase_price + ' / Sell ₹' + p.selling_price + bar) + '</span></div></div>' +
        '<div class="record-right"><span class="' + (low ? 'tag-low' : '') + '">' + p.current_stock + ' ' + esc(p.unit) + '</span>' +
        '<button type="button" class="small-action-btn" data-quick-restock="' + esc(p.name) + '" data-unit="' + esc(p.unit) + '">+10</button></div></li>';
    }).join('');
    el.inventoryList.querySelectorAll('[data-quick-restock]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchView('dashboard');
        stageConfirmation({
          intent: 'stock_delivery',
          item: btn.dataset.quickRestock,
          qty: 10,
          unit: btn.dataset.unit || 'packet',
          amount: 0
        }, 'INSERT INTO stock_deliveries ...; UPDATE products SET current_stock = current_stock + 10;', 'Add 10 ' + (btn.dataset.unit || 'packet') + ' of ' + btn.dataset.quickRestock + ' to stock?');
      });
    });
  }

  function renderAllDataViews(data) {
    const s = data.summary;
    const esc = Pages.esc;

    // Datalists
    el.inventoryDatalist.innerHTML = data.products.map(function (p) { return '<option value="' + esc(p.name) + '">'; }).join('');
    el.customerDatalist.innerHTML = data.customers.map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join('');
    el.supplierDatalist.innerHTML = data.suppliers.map(function (sup) { return '<option value="' + esc(sup.name) + '">'; }).join('');

    // Dashboard KPIs
    el.dashboardKpiGrid.innerHTML =
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiSalesToday')) + '</div><div class="kpi-value">₹' + Math.round(s.total_sales) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiExpensesToday')) + '</div><div class="kpi-value">₹' + Math.round(s.expenses_today) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiCustomerCredit')) + '</div><div class="kpi-value tag-udhaar">₹' + Math.round(s.total_udhaar) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiStockItems')) + '</div><div class="kpi-value">' + s.total_stock_items + ' (' + s.low_stock_count + ')</div></div>';

    // Dashboard Low Stock Alerts
    el.dashLowStockList.innerHTML = data.low_stock.length
      ? data.low_stock.slice(0, 4).map(function (p) {
        return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(p.name) + '</span>' +
          '<span class="record-sub">' + esc(p.min_stock + ' ' + p.unit) + '</span></div>' +
          '<div class="record-right"><span class="tag-low">' + p.current_stock + ' ' + esc(p.unit) + '</span>' +
          '<button type="button" class="small-action-btn" data-quick-restock="' + esc(p.name) + '" data-unit="' + esc(p.unit) + '">+10</button></div></li>';
      }).join('')
      : '<li class="record-item"><span class="muted">' + esc(ui('noLowStock')) + '</span></li>';

    // Dashboard Recent Transactions
    el.dashRecentList.innerHTML = data.recent_sales.slice(0, 5).map(function (tx) {
      const cls = tx.payment_mode === 'udhaar' ? 'tag-udhaar' : 'tag-paid';
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(tx.product_name) + ' (' + tx.qty + ' ' + esc(tx.unit) + ')</span>' +
        '<span class="record-sub">' + esc(tx.sale_date + ' • ' + tx.payment_mode.toUpperCase() + (tx.customer_name ? ' • ' + tx.customer_name : '')) + '</span></div>' +
        '<span class="amount-tag ' + cls + '">₹' + Math.round(tx.total_amount) + '</span></li>';
    }).join('');

    // Dashboard Supplier Dues
    const supDue = data.suppliers.filter(function (sup) { return sup.balance > 0; });
    el.dashSupplierDueList.innerHTML = supDue.length
      ? supDue.map(function (sup) {
        return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(sup.name) + '</span>' +
          '<span class="record-sub">' + esc(sup.notes || ui('lblSupplier')) + '</span></div>' +
          '<div class="record-right"><span class="amount-tag">₹' + Math.round(sup.balance) + '</span>' +
          '<button type="button" class="small-action-btn" data-pay-sup="' + esc(sup.name) + '" data-amt="' + Math.round(sup.balance) + '">' + esc(ui('btnPay')) + '</button></div></li>';
      }).join('')
      : '<li class="record-item"><span class="muted">' + esc(ui('noSupplierDues')) + '</span></li>';

    // Sales Page List
    const todaySales = data.recent_sales.filter(function (tx) { return tx.sale_date === data.today; });
    el.salesPageList.innerHTML = todaySales.length
      ? todaySales.map(function (tx) {
        return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(tx.product_name) + ' × ' + tx.qty + '</span>' +
          '<span class="record-sub">' + esc(tx.payment_mode.toUpperCase() + (tx.customer_name ? ' • ' + tx.customer_name : '')) + '</span></div>' +
          '<span class="amount-tag">₹' + Math.round(tx.total_amount) + '</span></li>';
      }).join('')
      : '<li class="record-item"><span class="muted">' + esc(ui('noSalesToday')) + '</span></li>';

    // Inventory Page (delegated to DukaanProductsUI for rich search, filter & management)
    if (global.DukaanProductsUI) {
      global.DukaanProductsUI.renderProductsCatalog(appRef);
      global.DukaanProductsUI.renderStockManagementPage(data);
    }

    el.deliveryHistoryList.innerHTML = data.deliveries.slice(0, 8).map(function (d) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">+' + d.qty + ' ' + esc(d.unit + ' ' + d.product_name) + '</span>' +
        '<span class="record-sub">' + esc(d.delivery_date + (d.supplier_name ? ' • ' + d.supplier_name : '')) + '</span></div>' +
        '<span class="amount-tag">₹' + Math.round(d.cost_amount) + '</span></li>';
    }).join('');

    // Customer Directory
    el.customerDirectoryList.innerHTML = data.customers.map(function (c) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(c.name) + '</span>' +
        '<span class="record-sub">Phone: ' + esc(c.phone || 'Not set') + ' • Total bought: ₹' + Math.round(c.total_purchases) + '</span></div>' +
        '<span class="amount-tag ' + (c.balance > 0 ? 'tag-udhaar' : 'tag-paid') + '">Udhaar ₹' + Math.round(c.balance) + '</span></li>';
    }).join('');

    // Udhaar Page
    el.udhaarTotalBadge.textContent = '₹' + Math.round(s.total_udhaar) + ' Due';
    el.udhaarList.innerHTML = data.customers.map(function (c) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(c.name) + '</span>' +
        '<span class="record-sub">' + esc(c.phone || 'No phone') + ' • Total bought ₹' + Math.round(c.total_purchases) + '</span></div>' +
        '<div class="record-right"><span class="amount-tag ' + (c.balance > 0 ? 'tag-udhaar' : 'tag-paid') + '">₹' + Math.round(c.balance) + '</span>' +
        (c.balance > 0 ? '<button type="button" class="small-action-btn" data-settle-cust="' + esc(c.name) + '" data-amt="' + Math.round(c.balance) + '">Pay</button>' : '') +
        '</div></li>';
    }).join('');

    const custPays = data.payments.filter(function (p) { return p.party_type === 'customer'; });
    el.customerPaymentsList.innerHTML = custPays.slice(0, 8).map(function (p) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(p.customer_name || 'Customer') + '</span>' +
        '<span class="record-sub">' + esc(p.payment_date + ' • ' + p.note) + '</span></div>' +
        '<span class="amount-tag tag-paid">₹' + Math.round(p.amount) + '</span></li>';
    }).join('');

    // Suppliers Page
    el.supplierList.innerHTML = data.suppliers.map(function (sup) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(sup.name) + '</span>' +
        '<span class="record-sub">' + esc((sup.phone || 'No phone') + (sup.notes ? ' • ' + sup.notes : '')) + '</span></div>' +
        '<div class="record-right"><span class="amount-tag">₹' + Math.round(sup.balance) + '</span>' +
        (sup.balance > 0 ? '<button type="button" class="small-action-btn" data-pay-sup="' + esc(sup.name) + '" data-amt="' + Math.round(sup.balance) + '">Pay</button>' : '') +
        '</div></li>';
    }).join('');

    // Expenses Page
    el.expensesList.innerHTML = data.expenses.slice(0, 15).map(function (e) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(e.note) + '</span>' +
        '<span class="record-sub">' + esc(e.expense_date + ' • ' + e.category) + '</span></div>' +
        '<span class="amount-tag tag-udhaar">₹' + Math.round(e.amount) + '</span></li>';
    }).join('');

    // Summary Page
    el.summaryKpiGrid.innerHTML =
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiSalesToday')) + '</div><div class="kpi-value">₹' + Math.round(s.total_sales) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiCashUpi')) + '</div><div class="kpi-value">₹' + Math.round(s.cash_sales + s.upi_sales) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiNetProfit')) + '</div><div class="kpi-value tag-paid">₹' + Math.round(s.net_profit_today) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">' + esc(ui('kpiUdhaarPending')) + '</div><div class="kpi-value tag-udhaar">₹' + Math.round(s.total_udhaar) + '</div></div>';

    el.summaryTopList.innerHTML = data.top_products.length
      ? data.top_products.map(function (p) {
        return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(p.name) + '</span>' +
          '<span class="record-sub">' + p.total_qty + ' ' + esc(p.unit) + '</span></div><span class="amount-tag">₹' + Math.round(p.total_revenue) + '</span></li>';
      }).join('')
      : '<li class="record-item"><span class="muted">' + esc(ui('noSalesToday')) + '</span></li>';

    el.summaryLowList.innerHTML = data.low_stock.length
      ? data.low_stock.map(function (p) {
        return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(p.name) + '</span>' +
          '<span class="record-sub">' + p.min_stock + ' ' + esc(p.unit) + '</span></div><span class="tag-low">' + p.current_stock + ' ' + esc(p.unit) + '</span></li>';
      }).join('')
      : '<li class="record-item"><span class="muted">' + esc(ui('noLowStock')) + '</span></li>';

    // Bind quick action buttons dynamically rendered
    document.querySelectorAll('[data-quick-restock]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchView('dashboard');
        stageConfirmation({
          intent: 'stock_delivery',
          item: btn.dataset.quickRestock,
          qty: 10,
          unit: btn.dataset.unit || 'packet',
          amount: 0
        }, 'INSERT INTO stock_deliveries ...; UPDATE products SET current_stock = current_stock + 10;', 'Add 10 ' + (btn.dataset.unit || 'packet') + ' of ' + btn.dataset.quickRestock + ' to stock?');
      });
    });
    document.querySelectorAll('[data-settle-cust]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchView('dashboard');
        stageConfirmation({
          intent: 'customer_payment',
          customer: btn.dataset.settleCust,
          amount: Number(btn.dataset.amt)
        }, 'INSERT INTO payments ...; UPDATE customers SET balance = MAX(0, balance - ?);', 'Record ₹' + btn.dataset.amt + ' payment from ' + btn.dataset.settleCust + ' against their credit?');
      });
    });
    document.querySelectorAll('[data-pay-sup]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchView('dashboard');
        stageConfirmation({
          intent: 'supplier_payment',
          supplier: btn.dataset.paySup,
          amount: Number(btn.dataset.amt)
        }, 'INSERT INTO payments ...; UPDATE suppliers SET balance = MAX(0, balance - ?);', 'Record ₹' + btn.dataset.amt + ' payment to supplier ' + btn.dataset.paySup + '?');
      });
    });

    if (currentView === 'analytics') Pages.renderAnalyticsPage(data, appRef);
  }

  async function recalculateBillFromServer(speakUpdated) {
    if (!pendingState || !pendingState.structured_json) return;
    const d = pendingState.structured_json;
    const items = (d.items && d.items.length) ? d.items : [{ product: d.item, quantity: d.qty || 1 }];
    try {
      const bill = await API.request('/api/billing/calculate', {
        method: 'POST',
        body: JSON.stringify({
          items: items,
          discount: Number(d.discount || 0),
          tax_percent: Number(d.tax_percent || 0),
          payment_mode: d.mode || 'cash',
          amount_paid: d.mode === 'partial' ? Number(d.amount_paid || 0) : null,
          cash_paid: Number(d.cash_paid || 0),
          upi_paid: Number(d.upi_paid || 0)
        })
      });
      if (bill.status !== 'ok') {
        showAssistantReply(bill.status === 'ambiguous_product' ? 'Multiple matching products found.' : 'Could not find price for item.', { kind: 'error' });
        return;
      }
      pendingState.bill = bill;
      d.items = bill.items;
      d.item = bill.items[0].product;
      d.qty = bill.items[0].quantity;
      d.unit_price = bill.items[0].unit_price;
      d.subtotal = bill.subtotal;
      d.discount = bill.discount;
      d.tax_amount = bill.tax_amount;
      d.grand_total = bill.grand_total;
      d.amount = bill.grand_total;
      d.amount_paid = bill.amount_paid;
      d.cash_paid = bill.cash_paid;
      d.upi_paid = bill.upi_paid;
      d.remaining_udhaar = bill.remaining_balance;
      pendingState.itemized_speech_text = bill.items.map(function (i) {
        return i.quantity + ' ' + i.product + ' × ₹' + i.unit_price + ' = ₹' + i.total_price;
      }).join('; ') + '. Total ₹' + bill.grand_total + '.';
      renderInteractivePanel();
      if (speakUpdated) {
        showAssistantReply('Total bill is ₹' + bill.grand_total + (bill.remaining_balance > 0 ? '. Remaining balance ₹' + bill.remaining_balance : '.'), { kind: 'confirmation', force: true });
      }
    } catch (err) {
      showAssistantReply('Calculation error: ' + err.message, { kind: 'error' });
    }
  }

  function renderLiveBillCalculator(d, bill, esc) {
    const items = (bill && bill.items) || d.items || [{ product: d.item, quantity: d.qty || 1, unit_price: d.unit_price || 0, total_price: d.amount || 0, unit: d.unit || 'packet' }];
    const subtotal = bill ? bill.subtotal : (d.subtotal !== undefined ? d.subtotal : (d.amount || 0));
    const discount = bill ? bill.discount : (d.discount || 0);
    const taxAmt = bill ? bill.tax_amount : (d.tax_amount || 0);
    const grandTotal = bill ? bill.grand_total : (d.grand_total !== undefined ? d.grand_total : (d.amount || 0));
    const paidAmt = bill ? bill.amount_paid : (d.amount_paid || 0);
    const remBal = bill ? bill.remaining_balance : (d.remaining_udhaar || 0);
    const mode = d.mode || '';

    const rowsHtml = items.map(function (it, idx) {
      return '<tr>' +
        '<td><strong>' + esc(it.product) + '</strong></td>' +
        '<td><div class="qty-stepper">' +
        '<button type="button" class="qty-step-btn" data-qty-dec="' + idx + '">−</button>' +
        '<span>' + esc(it.quantity) + '</span>' +
        '<button type="button" class="qty-step-btn" data-qty-inc="' + idx + '">+</button>' +
        '</div></td>' +
        '<td>₹' + esc(it.unit_price) + '</td>' +
        '<td><strong>₹' + esc(it.total_price) + '</strong></td>' +
        '<td><button type="button" class="bill-remove-btn" data-rem-item="' + idx + '" aria-label="Remove">✕</button></td>' +
        '</tr>';
    }).join('');

    const splitInputs = mode === 'split'
      ? '<label>Cash Paid (₹)<input type="number" id="billCashPaid" min="0" step="1" value="' + esc(d.cash_paid || 0) + '"></label>' +
        '<label>UPI Paid (₹)<input type="number" id="billUpiPaid" min="0" step="1" value="' + esc(d.upi_paid || 0) + '"></label>'
      : (mode === 'partial'
        ? '<label>Amount Paid Now (₹)<input type="number" id="billAmtPaid" min="0" step="1" value="' + esc(paidAmt) + '"></label>'
        : '');

    el.interactivePanel.innerHTML =
      '<p class="interactive-title">🧾 ' + esc(ui('billPreviewTitle')) + ':</p>' +
      '<div class="bill-header-row">' +
      '<label>' + esc(ui('lblCustomerName')) + '<input type="text" id="billCustomerInput" list="customerDatalist" placeholder="Walk-in" value="' + esc(d.customer || '') + '"></label>' +
      '<label>' + esc(ui('lblPaymentMode')) + '<select id="billModeSelect">' +
      '<option value=""' + (!mode ? ' selected' : '') + '>--</option>' +
      '<option value="cash"' + (mode === 'cash' ? ' selected' : '') + '>' + esc(ui('modeCash')) + '</option>' +
      '<option value="upi"' + (mode === 'upi' ? ' selected' : '') + '>' + esc(ui('modeUpi')) + '</option>' +
      '<option value="udhaar"' + (mode === 'udhaar' ? ' selected' : '') + '>' + esc(ui('modeUdhaar')) + '</option>' +
      '<option value="partial"' + (mode === 'partial' ? ' selected' : '') + '>Partial</option>' +
      '<option value="split"' + (mode === 'split' ? ' selected' : '') + '>Split (Cash + UPI)</option>' +
      '</select></label>' +
      '</div>' +
      '<div class="bill-table-wrap"><table class="bill-table"><thead><tr><th>' + esc(ui('lblProduct')) + '</th><th>' + esc(ui('lblQuantity')) + '</th><th>₹</th><th>' + esc(ui('lblGrandTotal')) + '</th><th></th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +
      '<div class="bill-add-row">' +
      '<input type="text" id="billAddItemInput" list="inventoryDatalist" placeholder="+">' +
      '<input type="number" id="billAddQtyInput" min="0.25" step="0.25" value="1">' +
      '<button type="button" id="billAddItemBtn">+ ' + esc(ui('lblProduct')) + '</button>' +
      '</div>' +
      '<div class="bill-meta-grid">' +
      '<label>Discount (₹)<input type="number" id="billDiscountInput" min="0" step="1" value="' + esc(discount) + '"></label>' +
      '<label>Tax (%)<input type="number" id="billTaxInput" min="0" step="0.5" value="' + esc(d.tax_percent || 0) + '"></label>' +
      splitInputs +
      '</div>' +
      '<div class="bill-totals-box">' +
      '<div class="bill-total-line"><span>' + esc(ui('lblSubtotal')) + '</span><span>₹' + esc(subtotal) + '</span></div>' +
      (discount > 0 ? '<div class="bill-total-line"><span>Discount</span><span>−₹' + esc(discount) + '</span></div>' : '') +
      (taxAmt > 0 ? '<div class="bill-total-line"><span>Tax</span><span>+₹' + esc(taxAmt) + '</span></div>' : '') +
      '<div class="bill-total-line bill-grand-line"><span>' + esc(ui('lblGrandTotal')) + '</span><span>₹' + esc(grandTotal) + '</span></div>' +
      '<div class="bill-total-line"><span>' + esc(ui('lblPaidAmt')) + '</span><span>₹' + esc(paidAmt) + '</span></div>' +
      (remBal > 0 ? '<div class="bill-total-line tag-udhaar"><strong>' + esc(ui('lblRemUdhaar')) + '</strong><strong>₹' + esc(remBal) + '</strong></div>' : '') +
      '</div>' +
      '<div class="bill-replay-row">' +
      '<button type="button" id="billReplayTotalBtn">🔊 ' + esc(ui('replayVoice')) + '</button>' +
      '<button type="button" id="billReplayItemsBtn">📋 ' + esc(ui('replayInLang')) + '</button>' +
      '</div>' +
      '<div class="btn-row">' +
      '<button type="button" class="btn-edit" id="billCalcBtn">🧮 ' + esc(ui('btnCalcTotal')) + '</button>' +
      '<button type="button" class="btn-confirm" id="btnConfirmSave">✓ ' + esc(ui('btnConfirm')) + '</button>' +
      '<button type="button" class="btn-cancel" id="btnCancelSave">✕ ' + esc(ui('btnCancel')) + '</button>' +
      '</div>';

    document.getElementById('billCustomerInput').addEventListener('change', function (e) {
      d.customer = e.target.value.trim();
    });
    document.getElementById('billModeSelect').addEventListener('change', function (e) {
      d.mode = e.target.value;
      if (d.mode && pendingState.stage === 'clarify') pendingState.stage = 'confirm';
      recalculateBillFromServer(true);
    });
    el.interactivePanel.querySelectorAll('[data-qty-dec]').forEach(function (b) {
      b.addEventListener('click', function () {
        const idx = Number(b.dataset.qtyDec);
        const cur = Number(items[idx].quantity) || 1;
        if (cur > 1) {
          items[idx].quantity = cur - 1;
          items[idx].override_price = false;
          d.items = items;
          recalculateBillFromServer(false);
        }
      });
    });
    el.interactivePanel.querySelectorAll('[data-qty-inc]').forEach(function (b) {
      b.addEventListener('click', function () {
        const idx = Number(b.dataset.qtyInc);
        items[idx].quantity = (Number(items[idx].quantity) || 1) + 1;
        items[idx].override_price = false;
        d.items = items;
        recalculateBillFromServer(false);
      });
    });
    el.interactivePanel.querySelectorAll('[data-rem-item]').forEach(function (b) {
      b.addEventListener('click', function () {
        const idx = Number(b.dataset.remItem);
        if (items.length <= 1) {
          cancelPending();
          return;
        }
        items.splice(idx, 1);
        d.items = items;
        recalculateBillFromServer(false);
      });
    });
    document.getElementById('billAddItemBtn').addEventListener('click', function () {
      const pName = document.getElementById('billAddItemInput').value.trim();
      const qVal = Number(document.getElementById('billAddQtyInput').value) || 1;
      if (!pName) return;
      items.push({ product: pName, quantity: qVal, override_price: false });
      d.items = items;
      recalculateBillFromServer(true);
    });
    document.getElementById('billCalcBtn').addEventListener('click', function () {
      d.customer = document.getElementById('billCustomerInput').value.trim();
      d.discount = Number(document.getElementById('billDiscountInput').value) || 0;
      d.tax_percent = Number(document.getElementById('billTaxInput').value) || 0;
      const apEl = document.getElementById('billAmtPaid');
      const cpEl = document.getElementById('billCashPaid');
      const upEl = document.getElementById('billUpiPaid');
      if (apEl) d.amount_paid = Number(apEl.value) || 0;
      if (cpEl) d.cash_paid = Number(cpEl.value) || 0;
      if (upEl) d.upi_paid = Number(upEl.value) || 0;
      recalculateBillFromServer(true);
    });
    document.getElementById('billReplayTotalBtn').addEventListener('click', function () {
      Voice.replayLast(settings().voiceSpeed);
    });
    document.getElementById('billReplayItemsBtn').addEventListener('click', function () {
      const txt = pendingState.itemized_speech_text || ('Total bill is ₹' + grandTotal);
      Voice.speakResponse({ text: txt, langCode: settings().language, kind: 'confirmation', speed: settings().voiceSpeed, force: true });
    });
    document.getElementById('btnConfirmSave').addEventListener('click', function () {
      d.customer = document.getElementById('billCustomerInput').value.trim();
      if (!d.mode) {
        showAssistantReply('How did the customer pay? Please choose a payment option.', { kind: 'confirmation', force: true });
        return;
      }
      if (remBal > 0 && !d.customer) {
        showAssistantReply('Please enter the customer name for the remaining udhaar balance.', { kind: 'confirmation', force: true });
        return;
      }
      confirmAndExecute();
    });
    document.getElementById('btnCancelSave').addEventListener('click', cancelPending);
  }

  function renderInteractivePanel() {
    if (!pendingState) {
      el.interactivePanel.classList.add('hidden');
      el.interactivePanel.innerHTML = '';
      return;
    }
    el.interactivePanel.classList.remove('hidden');
    const esc = Pages.esc;
    const d = pendingState.structured_json;

    // Show full Live Bill Calculator for any sale bill (in confirm or clarify stage)
    if (d && d.intent === 'sale' && (pendingState.bill || d.items || d.item)) {
      renderLiveBillCalculator(d, pendingState.bill, esc);
      return;
    }

    if (pendingState.stage === 'clarify') {
      const f = pendingState.missing_field;
      let buttons = '';
      if (f === 'mode') {
        buttons =
          '<button type="button" class="btn-paid-opt" data-mode="cash">Paid Cash</button>' +
          '<button type="button" class="btn-paid-opt" data-mode="upi">Paid UPI</button>' +
          '<button type="button" class="btn-udhaar-opt" data-mode="udhaar">Add to Udhaar</button>';
      } else if (f === 'product_action') {
        buttons =
          '<button type="button" class="btn-paid-opt" data-pact="update_existing">Update Existing Product</button>' +
          '<button type="button" class="btn-edit" data-pact="create_new">Create Separate Product</button>';
      } else if (f === 'selling_price') {
        buttons =
          '<button type="button" class="btn-edit" data-sp="5">₹5</button>' +
          '<button type="button" class="btn-edit" data-sp="10">₹10</button>' +
          '<button type="button" class="btn-edit" data-sp="20">₹20</button>' +
          '<button type="button" class="btn-edit" data-sp="50">₹50</button>';
      } else if (f === 'customer' && dashboardData) {
        buttons = dashboardData.customers.slice(0, 4).map(function (c) {
          return '<button type="button" class="btn-edit" data-cust="' + esc(c.name) + '">' + esc(c.name) + '</button>';
        }).join('');
      }
      el.interactivePanel.innerHTML =
        '<p class="interactive-title">Please complete missing detail (' + esc(f) + ') or reply by voice/text:</p>' +
        '<div class="btn-row">' + buttons + '<button type="button" class="btn-cancel" id="clarifyCancel">Cancel</button></div>';

      el.interactivePanel.querySelectorAll('[data-pact]').forEach(function (b) {
        b.addEventListener('click', function () {
          handleCommand(b.dataset.pact === 'update_existing' ? 'update existing' : 'create new', 1.0);
        });
      });
      el.interactivePanel.querySelectorAll('[data-sp]').forEach(function (b) {
        b.addEventListener('click', function () {
          handleCommand(b.dataset.sp + ' rupees', 1.0);
        });
      });

      el.interactivePanel.querySelectorAll('[data-mode]').forEach(function (b) {
        b.addEventListener('click', function () {
          d.mode = b.dataset.mode;
          if (d.mode === 'udhaar' && !d.customer) {
            pendingState = { stage: 'clarify', missing_field: 'customer', structured_json: d };
            renderInteractivePanel();
            showAssistantReply(ui('replyAskCustomer'), { kind: 'confirmation' });
          } else {
            const msg = d.mode === 'udhaar'
              ? 'Should I add ₹' + d.amount + ' for ' + d.qty + ' ' + d.item + ' to ' + d.customer + '’s udhaar?'
              : 'Record sale of ' + d.qty + ' ' + d.item + ' for ₹' + d.amount + ' (' + d.mode.toUpperCase() + ')?';
            stageConfirmation(d, 'INSERT INTO sales ...; UPDATE products ...', msg);
          }
        });
      });
      el.interactivePanel.querySelectorAll('[data-cust]').forEach(function (b) {
        b.addEventListener('click', function () {
          d.customer = b.dataset.cust;
          const msg = d.intent === 'customer_payment'
            ? 'Record ₹' + d.amount + ' payment from ' + d.customer + '?'
            : 'Should I add ₹' + d.amount + ' for ' + d.qty + ' ' + d.item + ' to ' + d.customer + '’s udhaar?';
          stageConfirmation(d, 'Parameterized SQL transaction', msg);
        });
      });
      document.getElementById('clarifyCancel').addEventListener('click', cancelPending);
      return;
    }

    // stage === 'confirm'
    let pills = '';
    Object.keys(d).forEach(function (k) {
      if (d[k] !== null && d[k] !== '' && k !== 'intent') {
        pills += '<div class="draft-pill"><small>' + esc(k) + '</small><strong>' + esc(d[k]) + '</strong></div>';
      }
    });

    let editBox = '';
    if (pendingState.editOpen) {
      editBox = '<div class="inline-edit-box">' +
        (d.qty !== undefined ? '<label>Qty<input type="number" id="edQty" step="0.25" value="' + esc(d.qty) + '"></label>' : '') +
        (d.amount !== undefined ? '<label>Amount (₹)<input type="number" id="edAmt" step="1" value="' + esc(d.amount || 0) + '"></label>' : '') +
        (d.customer !== undefined ? '<label>Customer<input type="text" id="edCust" value="' + esc(d.customer || '') + '"></label>' : '') +
        '</div>';
    }

    el.interactivePanel.innerHTML =
      '<p class="interactive-title">Confirm before saving to database (say “yes”, “correct”, or “cancel”):</p>' +
      '<div class="draft-summary-grid">' + pills + '</div>' +
      editBox +
      '<div class="btn-row">' +
      '<button type="button" class="btn-confirm" id="btnConfirmSave">✓ ' + esc(ui('btnConfirm')) + '</button>' +
      '<button type="button" class="btn-edit" id="btnToggleEdit">✎ ' + esc(ui('btnEdit')) + '</button>' +
      '<button type="button" class="btn-cancel" id="btnCancelSave">✕ ' + esc(ui('btnCancel')) + '</button>' +
      '</div>';

    document.getElementById('btnConfirmSave').addEventListener('click', confirmAndExecute);
    document.getElementById('btnToggleEdit').addEventListener('click', function () {
      if (pendingState.editOpen) {
        const q = document.getElementById('edQty');
        const a = document.getElementById('edAmt');
        const c = document.getElementById('edCust');
        if (q && Number(q.value) > 0) d.qty = Number(q.value);
        if (a && Number(a.value) >= 0) d.amount = Number(a.value);
        if (c) d.customer = c.value.trim();
        pendingState.editOpen = false;
      } else {
        pendingState.editOpen = true;
      }
      renderInteractivePanel();
    });
    document.getElementById('btnCancelSave').addEventListener('click', cancelPending);
  }

  function stageConfirmation(structuredJson, sqlPreview, readbackText) {
    pendingState = {
      stage: 'confirm',
      structured_json: structuredJson,
      sql_preview: sqlPreview,
      editOpen: false
    };
    renderInteractivePanel();
    showAssistantReply(readbackText, {
      kind: 'confirmation',
      sqlPreview: sqlPreview,
      force: settings().autoReadConfirmations
    });
  }

  async function confirmAndExecute() {
    if (!pendingState) return;
    if (pendingState.editOpen) {
      const q = document.getElementById('edQty');
      const a = document.getElementById('edAmt');
      const c = document.getElementById('edCust');
      if (q && Number(q.value) > 0) pendingState.structured_json.qty = Number(q.value);
      if (a && Number(a.value) >= 0) pendingState.structured_json.amount = Number(a.value);
      if (c) pendingState.structured_json.customer = c.value.trim();
    }

    const payload = pendingState.structured_json;
    try {
      const res = await API.executeConfirmed(payload, settings().language);
      pendingState = null;
      renderInteractivePanel();
      Voice.playChime('confirm');

      if (res.savedOnline) {
        lastSavedAction = res.response.last_saved || null;
        await refreshDashboard();
        await showAssistantReply(res.response.speech_text, { kind: 'confirmation', langCode: settings().language, replayMeta: res.response.replay_meta || null, force: true });
      } else {
        await refreshSyncBanner();
        await showAssistantReply(ui('replySavedOffline'), { kind: 'confirmation', langCode: settings().language, force: true });
      }
    } catch (err) {
      await showAssistantReply(ui('replySaveError', { error: err.message }), { kind: 'error', langCode: settings().language, force: true });
    }
  }

  function cancelPending() {
    pendingState = null;
    Voice.playChime('cancel');
    renderInteractivePanel();
    showAssistantReply(ui('replyCancelled'), { kind: 'answer', langCode: settings().language });
  }

  async function handleCommand(text, confidence) {
    const st = settings();
    const sess = global.DukaanVoiceSession;
    const epochAtSend = sess ? sess.getState().cancellation_epoch : 0;
    try {
      const res = global.DukaanHybridAI
        ? await global.DukaanHybridAI.interpretHybrid(text, st.language, confidence, pendingState, lastSavedAction, dashboardData && dashboardData.products)
        : await API.interpret(text, st.language, confidence, pendingState, lastSavedAction);
      if (sess && sess.getState().cancellation_epoch !== epochAtSend) {
        return; // Language switched mid-request: discard stale response cleanly
      }
      return applyInterpretResponse(res, st, { alreadySpoken: false });
    } catch (err) {
      showAssistantReply(ui('replySaveError', { error: err.message }), { kind: 'error', langCode: settings().language });
    }
  }

  function applyInterpretResponse(res, st, opts) {
    const sess = global.DukaanVoiceSession;
    const silentAudio = Boolean(opts && opts.alreadySpoken);
    if (res && res.auto_switched_language && res.language && res.language !== st.language) {
      API.saveSettings({ language: res.language });
      if (sess) sess.setSelectedLanguage(res.language);
      applyLanguageChrome();
    }
    if (sess && !sess.validateResponseLanguage(res)) {
      setAudioError('Language lock prevented displaying a mismatched language response.', null);
      return;
    }
    if (el.aiEngineBadge && res.ai_provider) {
      el.aiEngineBadge.textContent = res.ai_provider.indexOf('nano') >= 0 ? 'Gemini Nano (On-Device)' : 'Cloud / Backend AI';
    }
    if (res.status === 'error' || res.error) {
      return showAssistantReply(res.speech_text || 'Failed to fetch database information. Please try again.', { kind: 'error', interrupt: !silentAudio, noSpeak: silentAudio });
    }
      if (res.offline && res.localFallback) {
        // Offline client parser fallback
        const loc = res.localFallback;
        if (loc.type === 'confirm_pending') return confirmAndExecute();
        if (loc.type === 'cancel_pending') return cancelPending();
        if (loc.type === 'advance_draft') {
          const ev = global.DukaanParser.evaluateDraft(loc.draft);
          if (ev.ready) {
            return stageConfirmation(loc.draft, 'Offline Queue (IndexedDB)', 'Offline mode: confirm ' + (loc.draft.item || loc.draft.customer) + ' ₹' + (loc.draft.amount || 0) + '?');
          }
        }
        return showAssistantReply('Offline mode: please use the Quick Sale / Stock forms or tap Confirm.', { kind: 'answer' });
      }

      if (res.status === 'change_language' && res.target_language) {
        pendingState = null;
        renderInteractivePanel();
        setLanguage(res.target_language);
        return;
      }
      if (res.status === 'replay') {
        Voice.replayLast(settings().voiceSpeed);
        return;
      }
      if (res.status === 'confirmed_action') {
        return confirmAndExecute();
      }
      if (res.status === 'cancelled') {
        return cancelPending();
      }
      if (res.status === 'confirm') {
        pendingState = {
          stage: 'confirm',
          intent: res.intent,
          structured_json: res.structured_json,
          sql_preview: res.sql_preview,
          bill: res.bill || null,
          itemized_speech_text: res.itemized_speech_text || '',
          replayMeta: res.replay_meta || null,
          editOpen: false
        };
        renderInteractivePanel();
        return showAssistantReply(res.speech_text, {
          kind: 'confirmation',
          langCode: res.language,
          sqlPreview: res.sql_preview,
          replayMeta: res.replay_meta || null,
          force: !silentAudio && settings().autoReadConfirmations,
          noSpeak: silentAudio
        });
      }
      if (res.status === 'clarify') {
        pendingState = {
          stage: 'clarify',
          missing_field: res.missing_field,
          structured_json: res.structured_json,
          bill: res.bill || null,
          itemized_speech_text: res.itemized_speech_text || ''
        };
        renderInteractivePanel();
        return showAssistantReply(res.speech_text, { kind: 'confirmation', langCode: res.language });
      }
      if (res.status === 'disambiguate') {
        pendingState = { stage: 'disambiguate', candidates: res.candidates || [], structured_json: res.structured_json };
        el.interactivePanel.classList.remove('hidden');
        el.interactivePanel.innerHTML =
          '<p class="interactive-title">Multiple matching products found — please select one:</p>' +
          '<div class="btn-row">' +
          (res.candidates || []).map(function (c) {
            return '<button type="button" class="btn-edit" data-pick-prod="' + Pages.esc(c.name) + '">' + Pages.esc(c.name + ' (₹' + c.selling_price + '/' + c.unit + ')') + '</button>';
          }).join('') +
          '<button type="button" class="btn-cancel" id="disambigCancel">' + Pages.esc(ui('btnCancel')) + '</button></div>';
        el.interactivePanel.querySelectorAll('[data-pick-prod]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            res.structured_json.item = btn.dataset.pickProd;
            pendingState = null;
            handleCommand('sell ' + (res.structured_json.qty || 1) + ' ' + btn.dataset.pickProd, 1.0);
          });
        });
        document.getElementById('disambigCancel').addEventListener('click', cancelPending);
        return showAssistantReply(res.speech_text, { kind: 'confirmation', langCode: res.language });
      }
      if (res.status === 'answer') {
        pendingState = null;
        renderInteractivePanel();
        return showAssistantReply(res.speech_text, { kind: 'summary', langCode: res.language, sqlPreview: res.sql_preview, replayMeta: res.replay_meta || null, noSpeak: silentAudio });
      }
      // Uncertain
      return showAssistantReply(res.speech_text || ui('replyUnclear'), { kind: 'error', langCode: res.language || settings().language, noSpeak: silentAudio });
  }

  function triggerMic() {
    if (isListening) {
      Voice.stopListening();
      return;
    }
    if (global.DukaanActiveVoiceAgent && global.DukaanActiveVoiceAgent.continuousMode) {
      global.DukaanActiveVoiceAgent.stopHandsFree();
    }
    if (typeof global.DukaanReleaseMicHardware === 'function') {
      global.DukaanReleaseMicHardware();
    }
    const caps = Voice.getProviderCapabilities(settings().language);
    if (!caps.hasSpeechRec || !caps.asrSupported) {
      showAssistantReply(ui('greeting'), { kind: 'answer', langCode: settings().language, force: true });
      el.textCommandInput.focus();
      return;
    }
    Voice.startListening(settings().language, {
      onStart: function () {
        isListening = true;
        el.micBtn.classList.add('listening');
        el.micLabel.textContent = ui('listening');
        el.liveTranscript.textContent = '…';
        el.liveTranscript.classList.remove('hidden');
      },
      onInterim: function (txt) {
        el.liveTranscript.textContent = txt || '…';
      },
      onResult: function (transcript, confidence, inspected) {
        if (inspected && !inspected.valid && inspected.issues && inspected.issues.indexOf('empty_transcript') === -1) {
          const clarLang = inspected.detectedStyle === 'tanglish' ? 'tanglish' : settings().language;
          showAssistantReply(Langs.getUiText(clarLang, 'replyUnclear'), { kind: 'error', langCode: clarLang });
          return;
        }
        if (transcript) {
          handleCommand(transcript, confidence);
        } else {
          showAssistantReply(ui('replyNoSpeech'), { kind: 'error', langCode: settings().language });
        }
      },
      onError: function (err) {
        isListening = false;
        el.micBtn.classList.remove('listening');
        el.micLabel.textContent = ui('tapToSpeak');
        el.liveTranscript.classList.add('hidden');
        showAssistantReply(ui('replyMicError', { error: err }), {
          kind: 'error',
          langCode: settings().language,
          noSpeak: err === 'aborted' || err === 'no-speech'
        });
      },
      onEnd: function () {
        isListening = false;
        el.micBtn.classList.remove('listening');
        el.micLabel.textContent = ui('tapToSpeak');
        el.liveTranscript.classList.add('hidden');
      }
    });
  }

  function renderVoiceExamples() {
    const samples = [
      'Give Ravi 2 soaps, 3 biscuits, 1 oil packet and 4 tea packets.',
      'Ravi got 1 tea and 1 Parle-G.',
      'Ravi took two tea packets for 40 rupees on udhaar.',
      'Add 20 packets of biscuits to stock.',
      'Ravi paid 100 rupees against his credit.',
      'I paid 2000 rupees to my supplier.',
      'Today I spent 150 rupees for transportation.',
      'Only five oil packets are left.',
      'How much did I sell today?',
      'What was my profit today?',
      'Which product sold the most?',
      'Which products are running low?',
      'Who owes me money?',
      'Compare today’s sales with yesterday’s sales.'
    ];
    const langObj = Langs.getLanguage(settings().language);
    if (langObj.sampleVoice && samples.indexOf(langObj.sampleVoice) === -1) {
      samples.unshift(langObj.sampleVoice);
    }
    el.voiceExampleChips.innerHTML = '';
    samples.forEach(function (phrase) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'example-chip';
      btn.textContent = '“' + phrase + '”';
      btn.addEventListener('click', function () {
        switchView('dashboard');
        handleCommand(phrase, 1.0);
      });
      el.voiceExampleChips.appendChild(btn);
    });
  }

  async function renderVoicePageHistory() {
    const hist = await IDB.getVoiceHistory();
    if (!hist.length) {
      el.voicePageHistoryList.innerHTML = '<li class="record-item"><span class="muted">No voice responses cached yet.</span></li>';
      return;
    }
    el.voicePageHistoryList.innerHTML = hist.map(function (entry) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + Pages.esc(entry.text) + '</span>' +
        '<span class="record-sub">' + Pages.esc(entry.kind.toUpperCase() + ' • ' + entry.langCode) + '</span></div>' +
        '<div class="record-right">' +
        '<button type="button" class="small-action-btn" data-vrep="' + Pages.esc(entry.id) + '">🔊 Replay</button>' +
        '<button type="button" class="small-action-btn" data-vtr="' + Pages.esc(entry.id) + '">🌐 In Selected Lang</button>' +
        '</div></li>';
    }).join('');
    el.voicePageHistoryList.querySelectorAll('[data-vrep]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const found = hist.find(function (h) { return h.id === btn.dataset.vrep; });
        if (found) Voice.replayExactEntry(found, settings().voiceSpeed);
      });
    });
    el.voicePageHistoryList.querySelectorAll('[data-vtr]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const found = hist.find(function (h) { return h.id === btn.dataset.vtr; });
        if (found) triggerReplayInSelectedLanguage(found);
      });
    });
  }

  async function triggerReplayInSelectedLanguage(entryOverride) {
    const targetLang = settings().language;
    setAudioError('', null);
    el.audioLoadingNote.classList.remove('hidden');
    try {
      const res = await Voice.replayInSelectedLanguage(targetLang, settings().voiceSpeed, entryOverride);
      el.audioLoadingNote.classList.add('hidden');
      if (res && res.translatedText) {
        renderHighlightedText(res.translatedText, -1);
      }
      if (res && res.unavailable) {
        const langObj = Langs.getLanguage(targetLang);
        setAudioError('No verified ' + langObj.name + ' TTS voice on this device. Translated text is shown above.', null);
      } else if (res && res.error) {
        setAudioError(res.error, entryOverride || Voice.getCurrentEntry());
      }
    } catch (err) {
      el.audioLoadingNote.classList.add('hidden');
      setAudioError('Failed to generate translated replay: ' + err.message, entryOverride || Voice.getCurrentEntry());
    }
  }

  function bindEvents() {
    el.navTabs.forEach(function (tab) {
      tab.addEventListener('click', function () { switchView(tab.dataset.view); });
    });
    document.querySelectorAll('[data-go]').forEach(function (node) {
      node.addEventListener('click', function () { switchView(node.dataset.go); });
    });
    document.querySelectorAll('[data-speak-now]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchView('dashboard');
        triggerMic();
      });
    });

    el.micBtn.addEventListener('click', triggerMic);
    el.voicePageMicBtn.addEventListener('click', function () {
      switchView('dashboard');
      triggerMic();
    });

    el.textCommandForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const val = el.textCommandInput.value.trim();
      if (!val) return;
      el.textCommandInput.value = '';
      handleCommand(val, 1.0);
    });

    function doReplayLast() {
      setAudioError('', null);
      Voice.replayLast(settings().voiceSpeed).then(function (res) {
        if (res && (res.reason === 'nothing_to_replay' || res.reason === 'voice_unavailable' || res.reason === 'error')) {
          setAudioError(
            res.reason === 'nothing_to_replay'
              ? 'No previous voice response to replay yet.'
              : 'Audio playback unavailable on this device for the original language.',
            res.entry || null
          );
        }
      });
    }
    if (el.audioRetryBtn) {
      el.audioRetryBtn.addEventListener('click', function () {
        const retryEntry = lastFailedAudioEntry || Voice.getCurrentEntry();
        if (retryEntry) {
          setAudioError('', null);
          Voice.replayExactEntry(retryEntry, settings().voiceSpeed);
        }
      });
    }
    if (el.playBtn) {
      el.playBtn.addEventListener('click', function () {
        if (Voice.getPlaybackState() === 'paused') {
          Voice.resumeSpeaking();
        } else {
          doReplayLast();
        }
      });
    }
    el.replayBtn.addEventListener('click', doReplayLast);
    el.globalReplayBtn.addEventListener('click', doReplayLast);
    el.replayInLangBtn.addEventListener('click', function () { triggerReplayInSelectedLanguage(); });
    el.pauseResumeBtn.addEventListener('click', function () {
      if (Voice.getPlaybackState() === 'playing') Voice.pauseSpeaking();
      else if (Voice.getPlaybackState() === 'paused') Voice.resumeSpeaking();
    });
    el.stopBtn.addEventListener('click', function () { Voice.stopSpeaking(); });
    if (el.dashSpeedSelect) {
      el.dashSpeedSelect.addEventListener('change', function (e) {
        const sp = Number(e.target.value) || 0.92;
        API.saveSettings({ voiceSpeed: sp });
        const vs = document.getElementById('voiceSpeedSelect');
        if (vs) vs.value = String(sp);
      });
    }

    Voice.setHooks({
      onPlaybackChange: function (state) {
        const active = state === 'playing' || state === 'paused';
        el.replayBtn.classList.toggle('is-speaking', state === 'playing');
        el.pauseResumeBtn.classList.toggle('hidden', !active);
        el.stopBtn.classList.toggle('hidden', !active);
        el.pauseResumeBtn.textContent = state === 'paused' ? ('▶ ' + ui('resumeVoice')) : ('⏸ ' + ui('pauseVoice'));
      },
      onWordProgress: function (wordIdx, fullText) {
        if (settings().highlightWords && fullText === currentAssistantWords.join(' ')) {
          renderHighlightedText(fullText, wordIdx);
        }
      },
      onLoadingChange: function (isLoading) {
        el.audioLoadingNote.classList.toggle('hidden', !isLoading);
      },
      onAudioError: function (msg, entry) {
        setAudioError(msg, entry);
      }
    });

    const diagBtn = document.getElementById('refreshDiagBtn');
    if (diagBtn) {
      diagBtn.addEventListener('click', function () { Pages.renderDbAdminPage(); });
    }

    // Offline Sync with explicit confirmation
    el.syncNowBtn.addEventListener('click', async function () {
      const queue = await IDB.getPendingQueue();
      const ok = global.confirm('Confirm synchronizing ' + queue.length + ' offline transaction(s) to the SQL database?\n\n' + queue.map(function (q) { return '• ' + q.summary; }).join('\n'));
      if (!ok) return;
      try {
        const res = await API.syncPendingQueue();
        await refreshDashboard();
        showAssistantReply('Synced ' + res.syncedCount + ' offline transaction(s) cleanly.', { kind: 'confirmation', force: true });
      } catch (err) {
        global.alert('Sync failed: ' + err.message);
      }
    });

    // Forms
    el.saleModeInput.addEventListener('change', function () {
      el.saleCustomerWrap.classList.toggle('hidden', el.saleModeInput.value !== 'udhaar');
    });
    el.quickSaleForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const payload = {
        intent: 'sale',
        item: el.saleItemInput.value.trim(),
        qty: Number(el.saleQtyInput.value) || 1,
        unit: 'packet',
        amount: Number(el.saleAmountInput.value) || 0,
        mode: el.saleModeInput.value,
        customer: el.saleCustomerInput.value.trim()
      };
      if (payload.mode === 'udhaar' && !payload.customer) {
        global.alert('Please enter customer name for Udhaar sale.');
        return;
      }
      el.quickSaleForm.reset();
      el.saleQtyInput.value = '1';
      el.saleCustomerWrap.classList.add('hidden');
      switchView('dashboard');
      stageConfirmation(payload, 'INSERT INTO sales ...; UPDATE products ...', 'Record sale of ' + payload.qty + ' ' + payload.item + ' for ₹' + payload.amount + ' (' + payload.mode.toUpperCase() + ')?');
    });

    if (el.inventorySearchInput) {
      el.inventorySearchInput.addEventListener('input', function () {
        if (global.DukaanProductsUI) global.DukaanProductsUI.renderProductsCatalog(appRef);
      });
    }

    if (el.manualAddItemForm) {
      el.manualAddItemForm.addEventListener('submit', function (e) {
        e.preventDefault();
        const name = el.addItemNameInput.value.trim();
        const brand = el.addItemBrandInput ? el.addItemBrandInput.value.trim() : '';
        const cat = (el.addItemCatSelect && el.addItemCatSelect.value) || 'Other Products';
        const supplier = el.addItemSupplierInput ? el.addItemSupplierInput.value.trim() : '';
        const desc = el.addItemDescInput ? el.addItemDescInput.value.trim() : '';
        const purch = Number(el.addItemPurchInput.value) || 0;
        const sell = Number(el.addItemSellInput.value) || 0;
        const stock = Number(el.addItemStockInput.value) || 0;
        const unit = el.addItemUnitSelect.value || 'packet';
        const minStock = Number(el.addItemMinInput.value) || 5;
        const barcode = el.addItemBarcodeInput.value.trim();
        const expiry = el.addItemExpiryInput ? el.addItemExpiryInput.value : '';
        const file = el.addItemImageInput.files && el.addItemImageInput.files[0];

        function submitItem(imageData) {
          const payload = {
            intent: 'add_product',
            product_name: name,
            brand: brand,
            category: cat,
            supplier_name: supplier,
            description: desc,
            purchase_price: purch,
            selling_price: sell,
            opening_stock: stock,
            qty: stock,
            unit: unit,
            min_stock: minStock,
            barcode: barcode,
            expiry_date: expiry,
            image_data: imageData || ''
          };
          el.manualAddItemForm.reset();
          el.addItemStockInput.value = '20';
          el.addItemMinInput.value = '5';
          switchView('dashboard');
          stageConfirmation(
            payload,
            'INSERT INTO products (name, brand, category, description, purchase_price, selling_price, current_stock, unit, min_stock, barcode, expiry_date) VALUES (...);',
            'Add new item ' + name + ' (' + stock + ' ' + unit + ' at ₹' + sell + ' each)? Please confirm.'
          );
        }

        if (file) {
          const reader = new FileReader();
          reader.onload = function () { submitItem(String(reader.result || '').slice(0, 65000)); };
          reader.readAsDataURL(file);
        } else {
          submitItem('');
        }
      });
    }

    el.quickStockForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const payload = {
        intent: 'stock_delivery',
        item: el.stockItemInput.value.trim(),
        qty: Number(el.stockQtyInput.value) || 1,
        unit: 'packet',
        supplier: el.stockSupplierInput.value.trim(),
        amount: Number(el.stockCostInput.value) || 0,
        mode: 'paid'
      };
      el.quickStockForm.reset();
      el.stockQtyInput.value = '20';
      switchView('dashboard');
      stageConfirmation(payload, 'INSERT INTO stock_deliveries ...; UPDATE products ...', 'Add ' + payload.qty + ' ' + payload.item + ' to stock?');
    });

    el.quickExpenseForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const payload = {
        intent: 'expense',
        item: el.expenseNoteInput.value.trim(),
        note: el.expenseNoteInput.value.trim(),
        category: 'Shop Expense',
        amount: Number(el.expenseAmountInput.value) || 0
      };
      el.quickExpenseForm.reset();
      switchView('dashboard');
      stageConfirmation(payload, 'INSERT INTO expenses ...', 'Record ₹' + payload.amount + ' expense for ' + payload.note + '?');
    });

    el.addCustomerForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await API.request('/api/customers', {
          method: 'POST',
          body: JSON.stringify({ name: el.custNameInput.value.trim(), phone: el.custPhoneInput.value.trim() })
        });
        el.addCustomerForm.reset();
        await refreshDashboard();
      } catch (err) { global.alert(err.message); }
    });

    el.addSupplierForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        await API.request('/api/suppliers', {
          method: 'POST',
          body: JSON.stringify({ name: el.supNameInput.value.trim(), phone: el.supPhoneInput.value.trim() })
        });
        el.addSupplierForm.reset();
        await refreshDashboard();
      } catch (err) { global.alert(err.message); }
    });

    function speakTodaySummary() {
      if (!dashboardData) return;
      switchView('dashboard');
      if (settings().language && settings().language !== 'en-IN') {
        handleCommand('How much did I sell today?', 1.0);
        return;
      }
      const s = dashboardData.summary;
      const top = dashboardData.top_products[0] ? ' Top seller: ' + dashboardData.top_products[0].name + '.' : '';
      const low = dashboardData.low_stock.length ? ' ' + dashboardData.low_stock.length + ' items running low.' : '';
      const msg = 'Today’s sales are ₹' + Math.round(s.total_sales) + ', net profit ₹' + Math.round(s.net_profit_today) +
        ', expenses ₹' + Math.round(s.expenses_today) + ', pending customer credit ₹' + Math.round(s.total_udhaar) + '.' + top + low;
      showAssistantReply(msg, { kind: 'summary', force: true });
    }
    el.speakSummaryBtn.addEventListener('click', speakTodaySummary);
    el.speakAnalyticsBtn.addEventListener('click', speakTodaySummary);

    document.getElementById('applyTxFilterBtn').addEventListener('click', function () { Pages.renderTransactionsPage(appRef); });
    document.getElementById('langSettingsSearch').addEventListener('input', function () { Pages.renderLanguageSettingsPage(appRef); });

    document.getElementById('voiceSpeedSelect').addEventListener('change', function (e) {
      API.saveSettings({ voiceSpeed: Number(e.target.value) });
    });
    document.getElementById('voiceAutoReadChk').addEventListener('change', function (e) {
      API.saveSettings({ autoReadConfirmations: e.target.checked });
    });
    document.getElementById('voiceHighlightChk').addEventListener('change', function (e) {
      API.saveSettings({ highlightWords: e.target.checked });
    });
    document.getElementById('clearVoiceCacheBtn').addEventListener('click', async function () {
      await IDB.clearVoiceCache();
      Pages.renderVoiceSettingsPage(appRef);
    });

    document.getElementById('adminAlterForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        const res = await API.request('/api/admin/migrate', {
          method: 'POST',
          body: JSON.stringify({
            table_name: document.getElementById('alterTableSelect').value,
            column_name: document.getElementById('alterColInput').value.trim(),
            column_type: document.getElementById('alterTypeSelect').value
          })
        });
        document.getElementById('alterColInput').value = '';
        global.alert('Applied SQL migration: ' + res.sql);
        Pages.renderDbAdminPage();
      } catch (err) { global.alert(err.message); }
    });

    document.getElementById('loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        const res = await API.request('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            username: document.getElementById('loginUserInput').value.trim(),
            password: document.getElementById('loginPassInput').value
          })
        });
        API.setSession(res.access_token, res.user);
        updateAuthBadge();
        Pages.renderAuthPage(appRef);
      } catch (err) { global.alert(err.message); }
    });

    document.getElementById('quickAdminLoginBtn').addEventListener('click', async function () {
      try {
        const res = await API.request('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username: 'admin', password: 'admin123' })
        });
        API.setSession(res.access_token, res.user);
        updateAuthBadge();
        Pages.renderAuthPage(appRef);
      } catch (err) { global.alert(err.message); }
    });

    document.getElementById('registerForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      try {
        const res = await API.request('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            username: document.getElementById('regUserInput').value.trim(),
            full_name: document.getElementById('regNameInput').value.trim(),
            shop_name: document.getElementById('regShopInput').value.trim(),
            password: document.getElementById('regPassInput').value,
            role: 'owner'
          })
        });
        API.setSession(res.access_token, res.user);
        document.getElementById('registerForm').reset();
        updateAuthBadge();
        Pages.renderAuthPage(appRef);
      } catch (err) { global.alert(err.message); }
    });

    global.addEventListener('online', refreshDashboard);
    global.addEventListener('offline', refreshDashboard);
  }

  const appRef = {
    refreshDashboard: refreshDashboard,
    setLanguage: setLanguage,
    updateAuthBadge: updateAuthBadge,
    switchView: switchView,
    getDashboardData: function () { return dashboardData; }
  };

  async function init() {
    cacheElements();
    bindEvents();
    if (global.DukaanProductsUI) {
      global.DukaanProductsUI.bindProductEvents(appRef);
      global.DukaanProductsUI.loadCategories().then(global.DukaanProductsUI.populateCategorySelects);
    }
    if (el.dashSpeedSelect) {
      el.dashSpeedSelect.value = String(settings().voiceSpeed || 0.92);
    }
    if (global.DukaanVoiceSession) {
      global.DukaanVoiceSession.setSelectedLanguage(settings().language);
      const caps0 = Voice.getProviderCapabilities(settings().language);
      global.DukaanVoiceSession.updateStatus({
        speech_rec_status: caps0.asrSupported ? 'supported' : 'text_fallback',
        tts_status: caps0.ttsExactVoice ? 'browser_native' : 'server_audio'
      });
    }
    applyLanguageChrome();
    updateAuthBadge();
    renderHighlightedText(ui('greeting'), -1);
    API.connectVoiceSocket();
    await refreshDashboard();

    if (global.DukaanHybridAI && el.aiEngineBadge) {
      global.DukaanHybridAI.detectCapabilities().then(function (st) {
        if (st.status === 'available') {
          el.aiEngineBadge.textContent = 'Gemini Nano (On-Device)';
        } else if (st.status === 'downloadable') {
          el.aiEngineBadge.textContent = 'Nano Downloadable • Cloud Fallback';
        } else if (st.cloudConfigured) {
          el.aiEngineBadge.textContent = 'Gemini Cloud API Fallback';
        } else {
          el.aiEngineBadge.textContent = 'Backend SQL AI Fallback';
        }
      });
    }

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* optional */ });
    }

    initSiriVoiceAgent();
  }

  function initSiriVoiceAgent() {
    if (!global.DukaanVoiceAgent) return;
    const orbBtn = document.getElementById('siriOrbBtn');
    const stateBadge = document.getElementById('siriStateBadge');
    const permPill = document.getElementById('siriMicPermPill');
    const aiPill = document.getElementById('siriAiStatusPill');
    const toolPill = document.getElementById('siriToolStatusPill');
    const ttsPill = document.getElementById('siriTtsStatusPill');
    const sessionPill = document.getElementById('siriSessionStatusPill');
    const statusText = document.getElementById('siriStatusText');
    const micFill = document.getElementById('siriMicLevelFill');
    const startBtn = document.getElementById('siriStartBtn');
    const muteBtn = document.getElementById('siriMuteBtn');
    const interruptBtn = document.getElementById('siriInterruptBtn');
    const stopBtn = document.getElementById('siriStopBtn');
    const planStrip = document.getElementById('siriPlanStrip');
    const historyList = document.getElementById('siriHistoryList');
    const historyCount = document.getElementById('siriHistoryCount');
    if (!orbBtn || !startBtn) return;

    const STATES = global.DukaanVoiceAgent.VOICE_STATES;
    let recognition = null;
    let micStream = null;
    let audioCtx = null;
    let analyser = null;
    let meterRaf = null;
    let bargeCooldown = 0;
    let consecutiveAborts = 0;

    function releaseAudioMeterOnly() {
      if (meterRaf) { cancelAnimationFrame(meterRaf); meterRaf = null; }
      if (micStream) {
        micStream.getTracks().forEach(function (t) { try { t.stop(); } catch (_e) {} });
        micStream = null;
      }
      if (audioCtx) {
        try { audioCtx.close(); } catch (_e) {}
        audioCtx = null;
      }
      analyser = null;
      if (micFill) micFill.style.width = '0%';
    }

    function stopHardware() {
      consecutiveAborts = 0;
      releaseAudioMeterOnly();
      if (recognition) {
        try { recognition._callerStopped = true; recognition.onend = null; recognition.stop(); } catch (_e) {}
        recognition = null;
      }
    }
    global.DukaanReleaseMicHardware = stopHardware;

    function ensureRecognitionRunning() {
      const SpeechRec = global.SpeechRecognition || global.webkitSpeechRecognition;
      if (!SpeechRec || !agent.continuousMode || agent.muted) return;
      Voice.stopListening();
      if (recognition) {
        try { recognition.start(); } catch (_e) {}
        return;
      }
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      const selLang = settings().language || 'en-IN';
      rec.lang = selLang === 'tanglish' ? 'en-IN' : selLang;
      rec._callerStopped = false;

      rec.onspeechstart = function () {
        consecutiveAborts = 0;
        if (agent.state === STATES.SPEAKING || agent.state === STATES.THINKING) {
          agent.handleBargeIn();
        }
      };

      rec.onresult = function (event) {
        consecutiveAborts = 0;
        let interim = '';
        let finalText = '';
        let conf = 1.0;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          const t = r[0] ? r[0].transcript : '';
          if (r.isFinal) {
            finalText += t + ' ';
            conf = r[0] && typeof r[0].confidence === 'number' ? r[0].confidence : 1.0;
          } else {
            interim += t;
          }
        }
        if (interim.trim()) {
          if (agent.state === STATES.SPEAKING) agent.handleBargeIn();
          el.liveTranscript.textContent = interim.trim();
          el.liveTranscript.classList.remove('hidden');
        }
        if (finalText.trim()) {
          el.liveTranscript.classList.add('hidden');
          const token = API.getToken();
          const stNow = settings();
          const sess = global.DukaanVoiceSession;
          const sessId = sess ? sess.getState().conversation_id : 'default';
          agent.submitVoiceCommand({
            text: finalText.trim(),
            lang: stNow.language,
            selected_language: stNow.language,
            speech_recognition_language: rec.lang,
            tts_language: stNow.language,
            conversation_id: sessId,
            confidence: conf,
            pending: pendingState,
            last_saved: lastSavedAction,
            speed: stNow.voiceSpeed,
            authHeaders: token ? { Authorization: 'Bearer ' + token } : {}
          }).catch(function () {
            handleCommand(finalText.trim(), conf);
          });
        }
      };

      rec.onerror = function (ev) {
        if (rec._callerStopped) return;
        const code = ev && ev.error ? ev.error : '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          permPill.textContent = 'Mic: Permission denied';
          agent.stopHandsFree();
          stopHardware();
          agent.transition(STATES.ERROR, 'Microphone permission denied');
          return;
        }
        if (code === 'aborted' || code === 'audio-capture') {
          consecutiveAborts += 1;
          // Release simultaneous getUserMedia stream so Chrome SpeechRecognition can acquire exclusive audio input cleanly
          releaseAudioMeterOnly();
          if (consecutiveAborts > 2) {
            agent.stopHandsFree();
            stopHardware();
            agent.transition(STATES.IDLE, 'Mic interrupted by browser — tap Start Hands-Free or type below');
          }
        }
      };

      rec.onend = function () {
        if (rec._callerStopped) return;
        if (agent.continuousMode && !agent.muted && consecutiveAborts <= 2) {
          setTimeout(function () {
            if (agent.continuousMode && !agent.muted && recognition && consecutiveAborts <= 2) {
              try { recognition.start(); } catch (_e) {}
            }
          }, 280);
        }
      };

      recognition = rec;
      try { rec.start(); } catch (_e) {}
    }

    async function ensureMicHardware() {
      if (global.navigator && global.navigator.mediaDevices && global.navigator.mediaDevices.getUserMedia && !micStream) {
        micStream = await global.navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        permPill.textContent = 'Hands-Free: Mic Active';
        const Ctx = global.AudioContext || global.webkitAudioContext;
        if (Ctx) {
          audioCtx = new Ctx();
          const source = audioCtx.createMediaStreamSource(micStream);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          const sample = function () {
            if (!analyser) return;
            analyser.getByteFrequencyData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += buf[i];
            const pct = Math.min(100, Math.round((sum / buf.length / 96) * 100));
            if (micFill) micFill.style.width = pct + '%';
            if (agent.state === STATES.SPEAKING && pct > 52 && Date.now() > bargeCooldown) {
              bargeCooldown = Date.now() + 900;
              agent.handleBargeIn();
            }
            meterRaf = requestAnimationFrame(sample);
          };
          sample();
        }
      }
      ensureRecognitionRunning();
    }

    const agent = new global.DukaanVoiceAgent.VoiceAgentController({
      onStateChange: function (info) {
        orbBtn.dataset.state = info.state;
        stateBadge.dataset.state = info.state;
        stateBadge.textContent = info.state;
        statusText.textContent = info.detail;
        permPill.textContent = info.state === STATES.INTERRUPTED
          ? 'Mic: Interrupted'
          : (info.muted ? 'Mic: Inactive (Muted)' : (info.continuousMode ? 'Mic: Active' : 'Mic: Inactive'));
        if (aiPill) {
          if (info.state === STATES.PROCESSING) aiPill.textContent = 'AI: Understanding';
          else if (info.state === STATES.THINKING) aiPill.textContent = 'AI: Thinking';
          else if (info.state === STATES.SPEAKING) aiPill.textContent = 'AI: Completed';
          else if (info.state === STATES.ERROR) aiPill.textContent = 'AI: Failed';
          else aiPill.textContent = 'AI: Ready';
        }
        if (ttsPill) {
          if (info.muted) ttsPill.textContent = 'TTS: Muted';
          else if (info.state === STATES.PROCESSING || info.state === STATES.THINKING) ttsPill.textContent = 'TTS: Generating';
          else if (info.state === STATES.SPEAKING) ttsPill.textContent = 'TTS: Playing';
          else if (info.state === STATES.INTERRUPTED) ttsPill.textContent = 'TTS: Interrupted';
          else ttsPill.textContent = 'TTS: Completed';
        }
        if (sessionPill) {
          sessionPill.textContent = info.continuousMode ? 'Session: Continuous' : (info.state === STATES.IDLE ? 'Session: Inactive' : 'Session: Active');
        }
        stopBtn.classList.toggle('hidden', !info.continuousMode && info.state === STATES.IDLE);
        const canInterrupt = info.state === STATES.SPEAKING || info.state === STATES.THINKING || info.state === STATES.PROCESSING;
        interruptBtn.classList.toggle('hidden', !canInterrupt);
        muteBtn.setAttribute('aria-pressed', String(info.muted));
        muteBtn.textContent = info.muted ? '🔊 Unmute' : '🔇 Mute';
      },
      onPlanUpdate: function (planData) {
        if (!planStrip || !planData || !planData.steps || !planData.steps.length) {
          if (planStrip) planStrip.classList.add('hidden');
          if (toolPill) toolPill.textContent = 'Tools: Idle';
          return;
        }
        if (toolPill) {
          toolPill.textContent = planData.requires_confirmation
            ? 'Tools: Confirmation required'
            : (planData.verified ? 'Tools: Completed' : 'Tools: Executing');
        }
        planStrip.classList.remove('hidden');
        planStrip.textContent = 'Agent (' + (planData.tool_used || 'reasoning') + '): ' + planData.steps.map(function (s) { return s.label; }).join(' → ');
      },
      onHistoryUpdate: function (items) {
        if (!historyList || !historyCount) return;
        historyCount.textContent = String(items.length);
        historyList.innerHTML = items.map(function (it) {
          return '<div class="siri-history-entry ' + Pages.esc(it.role) + '"><strong>' + (it.role === 'user' ? 'You' : 'Assistant') + ':</strong> ' + Pages.esc(it.text) + '</div>';
        }).join('');
        historyList.scrollTop = historyList.scrollHeight;
      },
      onResult: function (res) {
        if (toolPill && res) {
          toolPill.textContent = res.requires_confirmation
            ? 'Tools: Confirmation required'
            : (res.status === 'error' ? 'Tools: Failed' : 'Tools: Completed');
        }
        if (sessionPill && res && res.telemetry) {
          sessionPill.textContent = 'Session: ' + (res.telemetry.total_latency_ms || 0) + ' ms';
        }
        applyInterpretResponse(res, settings(), { alreadySpoken: true });
      },
      onResumeListening: ensureRecognitionRunning,
      onStopListening: function () {
        if (recognition) {
          try { recognition.onend = null; recognition.stop(); } catch (_e) {}
          recognition = null;
        }
      }
    });

    async function activateHandsFree() {
      try {
        agent.startHandsFree();
        await ensureMicHardware();
      } catch (_err) {
        permPill.textContent = 'Mic: Permission Blocked';
        agent.stopHandsFree();
        stopHardware();
        agent.transition(STATES.ERROR, 'Allow microphone access or type your command below');
      }
    }

    startBtn.addEventListener('click', activateHandsFree);
    orbBtn.addEventListener('click', function () {
      if (agent.state === STATES.SPEAKING || agent.state === STATES.THINKING) {
        agent.handleBargeIn();
      } else if (!agent.continuousMode) {
        activateHandsFree();
      } else {
        agent.stopHandsFree();
        stopHardware();
      }
    });
    muteBtn.addEventListener('click', function () { agent.setMuted(!agent.muted); });
    interruptBtn.addEventListener('click', function () { agent.handleBargeIn(); });
    stopBtn.addEventListener('click', function () {
      agent.stopHandsFree();
      stopHardware();
    });
    global.DukaanActiveVoiceAgent = agent;
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
