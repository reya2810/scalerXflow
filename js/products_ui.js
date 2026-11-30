/**
 * Dukaan Dost — Advanced Product Management, Categories, Bulk CSV Import,
 * Stock Movements, Product Performance Analysis & Alerts UI Controller.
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

  let bulkPreviewRows = [];
  let cachedCategories = [];

  async function loadCategories() {
    try {
      const res = await global.DukaanAPI.request('/api/categories', { method: 'GET' });
      cachedCategories = res.categories || [];
      return cachedCategories;
    } catch (e) {
      return cachedCategories;
    }
  }

  function populateCategorySelects(cats) {
    const addSel = document.getElementById('addItemCatSelect');
    const filterSel = document.getElementById('prodFilterCategory');
    if (addSel) {
      addSel.innerHTML = cats.map(function (c) {
        return '<option value="' + esc(c.name) + '">' + esc(c.name) + '</option>';
      }).join('');
    }
    if (filterSel) {
      const cur = filterSel.value || 'all';
      filterSel.innerHTML = '<option value="all">All Categories</option>' + cats.map(function (c) {
        return '<option value="' + esc(c.name) + '">' + esc(c.name) + '</option>';
      }).join('');
      filterSel.value = cur;
    }
  }

  async function renderProductsCatalog(app) {
    const search = (document.getElementById('inventorySearchInput') ? document.getElementById('inventorySearchInput').value : '').trim();
    const cat = document.getElementById('prodFilterCategory') ? document.getElementById('prodFilterCategory').value : 'all';
    const status = document.getElementById('prodFilterStock') ? document.getElementById('prodFilterStock').value : 'all';
    const listEl = document.getElementById('inventoryList');
    if (!listEl) return;

    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (cat && cat !== 'all') qs.set('category', cat);
      if (status && status !== 'all') qs.set('stock_status', status);
      const res = await global.DukaanAPI.request('/api/products?' + qs.toString(), { method: 'GET' });
      const products = res.products || [];

      if (!products.length) {
        listEl.innerHTML = '<li class="record-item"><span class="muted">No products match this search/filter.</span></li>';
        return;
      }

      listEl.innerHTML = products.map(function (p) {
        const isOut = p.current_stock <= 0;
        const isLow = p.current_stock > 0 && p.current_stock <= p.min_stock;
        const thumb = p.image_data ? '<img src="' + esc(p.image_data) + '" alt="" style="width:42px;height:42px;border-radius:8px;object-fit:cover;">' : '';
        const meta = [
          p.brand ? p.brand : null,
          p.category,
          'Buy ₹' + p.purchase_price + ' / Sell ₹' + p.selling_price,
          p.barcode ? '#' + p.barcode : null,
          p.expiry_date ? 'Exp ' + p.expiry_date : null
        ].filter(Boolean).join(' • ');

        return '<li class="record-item" style="flex-direction:column;align-items:stretch;gap:8px;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
          '<div style="display:flex;align-items:center;gap:8px;">' + thumb +
          '<div class="record-main"><span class="record-title">' + esc(p.name) + (isOut ? ' 🔴' : (isLow ? ' ⚠️' : '')) + '</span>' +
          '<span class="record-sub">' + esc(meta) + '</span></div></div>' +
          '<span class="' + (isOut || isLow ? 'tag-low' : 'tag-paid') + '">' + p.current_stock + ' ' + esc(p.unit) + '</span>' +
          '</div>' +
          '<div class="btn-row">' +
          '<button type="button" class="small-action-btn" data-prod-detail="' + p.id + '">Details / History</button>' +
          '<button type="button" class="small-action-btn" data-prod-edit="' + p.id + '">Edit</button>' +
          '<button type="button" class="small-action-btn" data-prod-stock="' + p.id + '" data-name="' + esc(p.name) + '">Stock +/−</button>' +
          '<button type="button" class="small-action-btn danger-outline" data-prod-arch="' + p.id + '" data-name="' + esc(p.name) + '">Archive/Delete</button>' +
          '</div></li>';
      }).join('');

      listEl.querySelectorAll('[data-prod-detail]').forEach(function (btn) {
        btn.addEventListener('click', function () { openProductDetailBox(Number(btn.dataset.prodDetail)); });
      });
      listEl.querySelectorAll('[data-prod-edit]').forEach(function (btn) {
        btn.addEventListener('click', function () { openProductEditBox(Number(btn.dataset.prodEdit), app); });
      });
      listEl.querySelectorAll('[data-prod-stock]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          document.getElementById('stockAdjProductSelect').value = btn.dataset.prodStock;
          app.switchView('stock-mgmt');
        });
      });
      listEl.querySelectorAll('[data-prod-arch]').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          const ok = global.confirm('Archive or delete "' + btn.dataset.name + '"? Products linked to existing sales are safely archived instead of deleted.');
          if (!ok) return;
          try {
            const out = await global.DukaanAPI.request('/api/products/' + btn.dataset.prodArch + '?confirm=true', { method: 'DELETE' });
            global.alert(out.action === 'archived' ? ('Archived "' + out.name + '" to preserve sales history.') : ('Deleted "' + out.name + '".'));
            await app.refreshDashboard();
            renderProductsCatalog(app);
          } catch (err) { global.alert(err.message); }
        });
      });
    } catch (err) {
      listEl.innerHTML = '<li class="record-item"><span class="muted">Could not load products: ' + esc(err.message) + '</span></li>';
    }
  }

  async function openProductDetailBox(productId) {
    const box = document.getElementById('productDetailBox');
    if (!box) return;
    box.classList.remove('hidden');
    box.innerHTML = '<p class="muted">Loading details…</p>';
    try {
      const res = await global.DukaanAPI.request('/api/products/' + productId, { method: 'GET' });
      const p = res.product;
      const moves = (res.stock_movements || []).slice(0, 8).map(function (m) {
        return '<li>' + esc(m.created_at.slice(0, 10) + ' • ' + m.movement_type.toUpperCase() + ' ' + m.quantity + ' (' + m.previous_stock + ' → ' + m.new_stock + ') — ' + m.reason) + '</li>';
      }).join('') || '<li>No stock movements yet.</li>';
      const prices = (res.price_history || []).slice(0, 5).map(function (ph) {
        return '<li>' + esc(ph.created_at.slice(0, 10) + ' • Sell ₹' + ph.old_selling_price + ' → ₹' + ph.new_selling_price + ' (Buy ₹' + ph.old_purchase_price + ' → ₹' + ph.new_purchase_price + ')') + '</li>';
      }).join('') || '<li>No price changes recorded.</li>';

      box.innerHTML =
        '<div class="section-head"><h3>📋 ' + esc(p.name) + '</h3><button type="button" class="small-action-btn" id="closeDetailBoxBtn">Close</button></div>' +
        '<p class="muted">Brand: ' + esc(p.brand || '-') + ' • Category: ' + esc(p.category) + ' • Supplier: ' + esc(p.supplier_name || '-') + ' • Added: ' + esc((p.created_at || p.updated_at || '').slice(0, 10)) + '</p>' +
        (p.description ? '<p class="muted">' + esc(p.description) + '</p>' : '') +
        '<h4>Stock History</h4><ul class="muted" style="padding-inline-start:18px;">' + moves + '</ul>' +
        '<h4>Price History</h4><ul class="muted" style="padding-inline-start:18px;">' + prices + '</ul>';
      document.getElementById('closeDetailBoxBtn').addEventListener('click', function () { box.classList.add('hidden'); });
    } catch (err) {
      box.innerHTML = '<p class="muted">' + esc(err.message) + '</p>';
    }
  }

  async function openProductEditBox(productId, app) {
    const box = document.getElementById('productDetailBox');
    if (!box) return;
    box.classList.remove('hidden');
    const res = await global.DukaanAPI.request('/api/products/' + productId, { method: 'GET' });
    const p = res.product;
    box.innerHTML =
      '<div class="section-head"><h3>✎ Edit ' + esc(p.name) + '</h3><button type="button" class="small-action-btn" id="closeEditBoxBtn">Close</button></div>' +
      '<form class="quick-form" id="inlineEditProductForm">' +
      '<div class="form-row"><label>Name<input type="text" id="edProdName" value="' + esc(p.name) + '" required></label>' +
      '<label>Brand<input type="text" id="edProdBrand" value="' + esc(p.brand || '') + '"></label></div>' +
      '<div class="form-row"><label>Purchase Price (₹)<input type="number" step="0.5" id="edProdPurch" value="' + esc(p.purchase_price) + '"></label>' +
      '<label>Selling Price (₹)<input type="number" step="0.5" id="edProdSell" value="' + esc(p.selling_price) + '" required></label></div>' +
      '<div class="form-row"><label>Min Stock Alert<input type="number" step="1" id="edProdMin" value="' + esc(p.min_stock) + '"></label>' +
      '<label>Expiry Date<input type="date" id="edProdExp" value="' + esc(p.expiry_date || '') + '"></label></div>' +
      '<button type="submit" class="primary-btn full-btn">Confirm &amp; Save Changes</button>' +
      '</form>';
    document.getElementById('closeEditBoxBtn').addEventListener('click', function () { box.classList.add('hidden'); });
    document.getElementById('inlineEditProductForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      if (!global.confirm('Save product updates and record any price changes to history?')) return;
      await global.DukaanAPI.request('/api/products/' + productId, {
        method: 'PUT',
        body: JSON.stringify({
          name: document.getElementById('edProdName').value.trim(),
          brand: document.getElementById('edProdBrand').value.trim(),
          purchase_price: Number(document.getElementById('edProdPurch').value) || 0,
          selling_price: Number(document.getElementById('edProdSell').value) || 0,
          min_stock: Number(document.getElementById('edProdMin').value) || 5,
          expiry_date: document.getElementById('edProdExp').value
        })
      });
      box.classList.add('hidden');
      await app.refreshDashboard();
      renderProductsCatalog(app);
    });
  }

  async function renderCategoriesPage(app) {
    const cats = await loadCategories();
    populateCategorySelects(cats);
    const listEl = document.getElementById('categoriesList');
    if (!listEl) return;
    listEl.innerHTML = cats.map(function (c) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(c.name) + '</span>' +
        '<span class="record-sub">' + c.product_count + ' product(s)</span></div>' +
        '<button type="button" class="small-action-btn" data-ren-cat="' + c.id + '" data-old="' + esc(c.name) + '">Rename</button></li>';
    }).join('');
    listEl.querySelectorAll('[data-ren-cat]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const nextName = global.prompt('Rename category "' + btn.dataset.old + '" to:', btn.dataset.old);
        if (!nextName || !nextName.trim()) return;
        await global.DukaanAPI.request('/api/categories/' + btn.dataset.renCat, {
          method: 'PUT',
          body: JSON.stringify({ name: nextName.trim() })
        });
        await renderCategoriesPage(app);
        await app.refreshDashboard();
      });
    });
  }

  async function renderStockManagementPage(data) {
    const sel = document.getElementById('stockAdjProductSelect');
    if (sel && data && data.products) {
      const prev = sel.value;
      sel.innerHTML = data.products.map(function (p) {
        return '<option value="' + p.id + '">' + esc(p.name + ' (' + p.current_stock + ' ' + p.unit + ')') + '</option>';
      }).join('');
      if (prev) sel.value = prev;
    }
    const movEl = document.getElementById('stockMovementsList');
    if (movEl && data && data.products && data.products[0]) {
      const pid = sel && sel.value ? sel.value : data.products[0].id;
      try {
        const det = await global.DukaanAPI.request('/api/products/' + pid, { method: 'GET' });
        movEl.innerHTML = (det.stock_movements || []).map(function (m) {
          return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(m.movement_type.toUpperCase() + ' ' + m.quantity) + '</span>' +
            '<span class="record-sub">' + esc(m.created_at.slice(0, 10) + ' • ' + m.previous_stock + ' → ' + m.new_stock + ' • ' + m.reason) + '</span></div></li>';
        }).join('') || '<li class="record-item"><span class="muted">No stock movements for this product yet.</span></li>';
      } catch (e) { /* ignore */ }
    }
  }

  async function renderProductAnalysisPage() {
    const rangeSel = document.getElementById('paRangeSelect').value;
    const fromVal = document.getElementById('paDateFrom').value;
    const toVal = document.getElementById('paDateTo').value;
    const searchQ = (document.getElementById('paTableSearch').value || '').trim().toLowerCase();
    const lang = global.DukaanAPI.getSettings().language;

    const qs = new URLSearchParams({ range: rangeSel, lang: lang });
    if (rangeSel === 'custom' && fromVal && toVal) {
      qs.set('date_from', fromVal);
      qs.set('date_to', toVal);
    }

    const res = await global.DukaanAPI.request('/api/products/analysis/report?' + qs.toString(), { method: 'GET' });
    const s = res.summary;

    document.getElementById('paKpiGrid').innerHTML =
      '<div class="kpi-card"><div class="kpi-label">Total Products</div><div class="kpi-value">' + s.total_products + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Total Stock Units</div><div class="kpi-value">' + s.total_inventory_qty + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Inventory Purchase Value (' + s.costed_product_count + ' costed)</div><div class="kpi-value">₹' + Math.round(s.total_purchase_value) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Potential Selling Value</div><div class="kpi-value tag-paid">₹' + Math.round(s.total_potential_selling_value) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Period Sales Revenue</div><div class="kpi-value">₹' + Math.round(s.total_period_revenue) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Low / Out / Zero Sales</div><div class="kpi-value tag-udhaar">' + s.low_stock_count + ' / ' + s.out_of_stock_count + ' / ' + s.no_sales_count + '</div></div>';

    // Recommendations
    document.getElementById('paRecommendationsList').innerHTML = (res.recommendations || []).map(function (r) {
      return '<li class="record-item"><span class="record-title">💡 ' + esc(r) + '</span></li>';
    }).join('');

    // Category performance bar chart
    const cats = (res.category_performance || []).slice(0, 6);
    const maxCatRev = Math.max(100, ...cats.map(function (c) { return c.revenue || 0; }));
    document.getElementById('paCategoryChart').innerHTML = cats.map(function (c) {
      const pct = Math.round(((c.revenue || 0) / maxCatRev) * 100);
      return '<div style="margin-bottom:8px;"><div style="display:flex;justify-content:space-between;font-size:0.84rem;font-weight:700;"><span>' + esc(c.category) + ' (' + c.qty_sold + ' sold)</span><span>₹' + Math.round(c.revenue) + '</span></div>' +
        '<div style="height:10px;background:#eef3ef;border-radius:999px;overflow:hidden;"><div style="width:' + pct + '%;height:100%;background:#0f6b4e;"></div></div></div>';
    }).join('');

    // Searchable Performance Table (distinguishing Revenue vs Gross Profit!)
    const rows = (res.product_performance || []).filter(function (p) {
      return !searchQ || p.name.toLowerCase().includes(searchQ) || (p.category || '').toLowerCase().includes(searchQ);
    });
    document.getElementById('paTableBody').innerHTML = rows.map(function (p) {
      const gpText = p.gross_profit === null ? 'No cost' : ('₹' + Math.round(p.gross_profit));
      return '<tr><td><strong>' + esc(p.name) + '</strong><br><small class="muted">' + esc(p.category) + '</small></td>' +
        '<td>' + p.qty_sold + '</td>' +
        '<td>₹' + Math.round(p.revenue) + '</td>' +
        '<td>' + gpText + '</td>' +
        '<td>' + p.current_stock + '</td></tr>';
    }).join('');

    // Best, Slow, No-Sales lists
    document.getElementById('paBestList').innerHTML = (res.best_selling || []).map(function (p) {
      return '<li class="record-item"><span class="record-title">' + esc(p.name) + '</span><span class="amount-tag tag-paid">' + p.qty_sold + ' sold • ₹' + Math.round(p.revenue) + '</span></li>';
    }).join('') || '<li class="record-item"><span class="muted">No sales in selected range.</span></li>';

    document.getElementById('paNoSalesList').innerHTML = (res.no_sales_in_period || []).map(function (p) {
      return '<li class="record-item"><span class="record-title">' + esc(p.name) + '</span><span class="muted">Stock: ' + p.current_stock + ' ' + esc(p.unit) + '</span></li>';
    }).join('') || '<li class="record-item"><span class="muted">Every product recorded sales!</span></li>';
  }

  async function renderAlertsPage(app) {
    const res = await global.DukaanAPI.request('/api/alerts', { method: 'GET' });
    const listEl = document.getElementById('alertsPageList');
    const badge = document.getElementById('alertsUnreviewedBadge');
    if (badge) badge.textContent = res.unreviewed_count + ' Unreviewed';

    if (!res.alerts.length) {
      listEl.innerHTML = '<li class="record-item"><span class="muted">No low-stock, out-of-stock, or expiry alerts right now!</span></li>';
      return;
    }

    listEl.innerHTML = res.alerts.map(function (a) {
      return '<li class="record-item"><div class="record-main"><span class="record-title">' + esc(a.product_name) + (a.severity === 'high' ? ' 🔴' : ' ⚠️') + '</span>' +
        '<span class="record-sub">' + esc(a.message + (a.reviewed_at ? ' • Reviewed ' + a.reviewed_at.slice(0, 10) : '')) + '</span></div>' +
        '<div class="record-right">' +
        (!a.reviewed_at ? '<button type="button" class="small-action-btn" data-rev-id="' + a.product_id + '" data-rev-type="' + esc(a.alert_type) + '">Mark Reviewed</button>' : '<span class="muted">✓ Reviewed</span>') +
        '</div></li>';
    }).join('');

    listEl.querySelectorAll('[data-rev-id]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        await global.DukaanAPI.request('/api/alerts/review', {
          method: 'POST',
          body: JSON.stringify({ product_id: Number(btn.dataset.revId), alert_type: btn.dataset.revType })
        });
        renderAlertsPage(app);
      });
    });
  }

  function bindProductEvents(app) {
    ['prodFilterCategory', 'prodFilterStock'].forEach(function (id) {
      const node = document.getElementById(id);
      if (node) node.addEventListener('change', function () { renderProductsCatalog(app); });
    });

    const catForm = document.getElementById('addCategoryForm');
    if (catForm) {
      catForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const name = document.getElementById('newCategoryNameInput').value.trim();
        if (!name) return;
        await global.DukaanAPI.request('/api/categories', { method: 'POST', body: JSON.stringify({ name: name }) });
        catForm.reset();
        renderCategoriesPage(app);
      });
    }

    const stockAdjForm = document.getElementById('stockAdjustForm');
    if (stockAdjForm) {
      stockAdjForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const pid = Number(document.getElementById('stockAdjProductSelect').value);
        const mtype = document.getElementById('stockAdjTypeSelect').value;
        const qty = Number(document.getElementById('stockAdjQtyInput').value);
        const reason = document.getElementById('stockAdjReasonInput').value.trim();
        if (!global.confirm('Confirm ' + mtype.toUpperCase() + ' of ' + qty + ' units?')) return;
        try {
          await global.DukaanAPI.request('/api/products/' + pid + '/stock', {
            method: 'POST',
            body: JSON.stringify({ movement_type: mtype, quantity: qty, reason: reason, client_tx_id: 'stk-' + Date.now() })
          });
          stockAdjForm.reset();
          await app.refreshDashboard();
          renderStockManagementPage(app.getDashboardData());
        } catch (err) { global.alert(err.message); }
      });
      document.getElementById('stockAdjProductSelect').addEventListener('change', function () {
        renderStockManagementPage(app.getDashboardData());
      });
    }

    // Bulk CSV / Multi-row Import
    const csvInput = document.getElementById('bulkCsvFileInput');
    if (csvInput) {
      csvInput.addEventListener('change', function () {
        const f = csvInput.files && csvInput.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = function () {
          document.getElementById('bulkCsvTextarea').value = String(reader.result || '');
        };
        reader.readAsText(f);
      });
    }

    const previewBtn = document.getElementById('bulkPreviewBtn');
    if (previewBtn) {
      previewBtn.addEventListener('click', async function () {
        const csvText = document.getElementById('bulkCsvTextarea').value.trim();
        if (!csvText) { global.alert('Paste CSV rows or choose a CSV file first.'); return; }
        const res = await global.DukaanAPI.request('/api/products/bulk/preview', {
          method: 'POST',
          body: JSON.stringify({ csv_text: csvText })
        });
        bulkPreviewRows = res.valid_rows || [];
        const box = document.getElementById('bulkPreviewBox');
        box.classList.remove('hidden');
        const errsHtml = (res.error_rows || []).map(function (er) {
          return '<li class="tag-low">Row ' + er.row + ' (' + esc(er.product_name) + '): ' + esc(er.errors.join(', ')) + '</li>';
        }).join('');
        const okHtml = bulkPreviewRows.map(function (r) {
          return '<li>' + esc(r.product_name + ' — ' + r.stock_quantity + ' ' + r.unit + ' @ ₹' + r.selling_price + ' (' + r.category + ')') + '</li>';
        }).join('');
        box.innerHTML =
          '<p><strong>Valid:</strong> ' + res.valid_count + ' • <strong>Errors:</strong> ' + res.error_count + '</p>' +
          (errsHtml ? '<ul>' + errsHtml + '</ul>' : '') +
          (okHtml ? '<ul>' + okHtml + '</ul>' : '') +
          (bulkPreviewRows.length ? '<button type="button" class="primary-btn full-btn" id="bulkCommitBtn">Confirm &amp; Import ' + bulkPreviewRows.length + ' Valid Product(s)</button>' : '');
        const cBtn = document.getElementById('bulkCommitBtn');
        if (cBtn) {
          cBtn.addEventListener('click', async function () {
            const out = await global.DukaanAPI.request('/api/products/bulk/commit', {
              method: 'POST',
              body: JSON.stringify({ rows: bulkPreviewRows, confirmed: true })
            });
            box.classList.add('hidden');
            document.getElementById('bulkCsvTextarea').value = '';
            global.alert('Successfully imported ' + out.imported_count + ' product(s)!');
            await app.refreshDashboard();
            renderProductsCatalog(app);
          });
        }
      });
    }

    const paRange = document.getElementById('paRangeSelect');
    if (paRange) {
      paRange.addEventListener('change', function () {
        document.getElementById('paCustomDates').classList.toggle('hidden', paRange.value !== 'custom');
        renderProductAnalysisPage();
      });
    }
    const paApply = document.getElementById('paApplyBtn');
    if (paApply) paApply.addEventListener('click', renderProductAnalysisPage);
    const paSearch = document.getElementById('paTableSearch');
    if (paSearch) paSearch.addEventListener('input', renderProductAnalysisPage);
  }

  global.DukaanProductsUI = {
    loadCategories: loadCategories,
    populateCategorySelects: populateCategorySelects,
    renderProductsCatalog: renderProductsCatalog,
    renderCategoriesPage: renderCategoriesPage,
    renderStockManagementPage: renderStockManagementPage,
    renderProductAnalysisPage: renderProductAnalysisPage,
    renderAlertsPage: renderAlertsPage,
    bindProductEvents: bindProductEvents
  };
})(window);
