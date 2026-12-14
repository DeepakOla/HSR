/* global document, fetch, URL, window */
(function () {
  var scriptEl = document.currentScript;
  if (!scriptEl) return;

  var stationId = scriptEl.getAttribute('data-hsr-station') || '';
  if (!stationId) return;

  var FALLBACK_ORIGIN = 'https://hsrcng.app';
  var resolveSafeHttpOrigin = function (candidate, fallback, allowRelative) {
    if (!candidate) return fallback;
    try {
      var trimmed = String(candidate).trim();
      if (!allowRelative && !/^https?:\/\//i.test(trimmed)) {
        return fallback;
      }
      var parsed = allowRelative
        ? new URL(trimmed, window.location.origin)
        : new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed or relative origin overrides and fall back safely
    }
    return fallback;
  };
  var scriptOrigin = resolveSafeHttpOrigin(scriptEl.src, FALLBACK_ORIGIN, true);
  var rawBaseUrl = scriptEl.getAttribute('data-hsr-origin');
  var baseUrl = rawBaseUrl ? resolveSafeHttpOrigin(rawBaseUrl, FALLBACK_ORIGIN, false) : scriptOrigin;
  var buildSafeUrl = function (path) {
    try {
      var target = new URL(path, baseUrl);
      if (target.protocol === 'https:' || target.protocol === 'http:') {
        return target.href;
      }
    } catch {
      // Fall back to canonical https origin below
    }
    return FALLBACK_ORIGIN + (path.charAt(0) === '/' ? path : '/' + path);
  };
  var isSafeDataImage = function (uri) {
    return typeof uri === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(uri.trim());
  };
  var containerId = scriptEl.getAttribute('data-hsr-target') || '';
  var host = containerId ? document.getElementById(containerId) : document.createElement('div');
  if (!host) return;
  if (!containerId && scriptEl.parentNode) {
    scriptEl.parentNode.insertBefore(host, scriptEl.nextSibling);
  }

  var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  root.innerHTML =
    '<style>' +
    '.hsr-box{font-family:system-ui,-apple-system,sans-serif;border:1px solid #cbd5e1;border-radius:12px;padding:16px;background:#fff;color:#0a1128;max-width:460px}' +
    '.hsr-title{margin:0 0 6px;font-size:17px;font-weight:800}' +
    '.hsr-meta{font-size:12px;color:#475569;margin:0 0 12px}' +
    '.hsr-field{display:flex;flex-direction:column;gap:4px;margin-bottom:10px;font-size:12px;font-weight:600}' +
    '.hsr-inp{padding:8px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px}' +
    '.hsr-btn{width:100%;background:#ea580c;color:#fff;border:0;padding:10px;border-radius:8px;font-weight:700;cursor:pointer;font-size:14px}' +
    '.hsr-msg{margin-top:10px;font-size:12px;padding:8px;border-radius:6px;background:#f1f5f9}' +
    '</style>' +
    '<div class="hsr-box">' +
    '<h3 class="hsr-title">Book CNG Cylinder Hydrotesting Slot</h3>' +
    '<p class="hsr-meta" id="hsr-meta">Loading station PESO &amp; tariff details...</p>' +
    '<form id="hsr-form">' +
    '<div class="hsr-field"><span>Date (Mon–Fri)</span><input type="date" id="hsr-date" class="hsr-inp" required /></div>' +
    '<div class="hsr-field"><span>Vehicle Class</span><select id="hsr-class" class="hsr-inp"><option value="CAR">Car / Taxi</option><option value="TRUCK_BUS">Truck / Bus</option></select></div>' +
    '<div class="hsr-field"><span>Cylinders (1–6 Self-Service)</span><input type="number" id="hsr-cyls" class="hsr-inp" min="1" max="6" value="1" required /></div>' +
    '<div class="hsr-field"><span>Slot Window</span><select id="hsr-slot" class="hsr-inp" required></select></div>' +
    '<div class="hsr-field"><span>Vehicle Reg No.</span><input type="text" id="hsr-reg" placeholder="HR47X1234" class="hsr-inp" required /></div>' +
    '<div class="hsr-field"><span>Owner Name (as per RC)</span><input type="text" id="hsr-name" placeholder="Owner Legal Name" class="hsr-inp" required /></div>' +
    '<div class="hsr-field"><span>10-Digit Mobile</span><input type="tel" id="hsr-mobile" placeholder="9811XXXXXX" class="hsr-inp" required /></div>' +
    '<div class="hsr-field"><label><input type="checkbox" id="hsr-terms" required /> I accept empty-tank (&lt;10%) arrival, gate tariff vs fee split, and <a id="hsr-terms-link" target="_blank" rel="noopener noreferrer">Terms</a> &amp; <a id="hsr-refund-link" target="_blank" rel="noopener noreferrer">Refund Policy</a>.</label></div>' +
    '<button type="submit" class="hsr-btn">Reserve Verified Slot</button>' +
    '<div class="hsr-msg" id="hsr-msg" style="display:none"></div>' +
    '</form></div>';

  var termsLinkEl = root.getElementById('hsr-terms-link');
  var refundLinkEl = root.getElementById('hsr-refund-link');
  if (termsLinkEl) termsLinkEl.href = buildSafeUrl('/terms/');
  if (refundLinkEl) refundLinkEl.href = buildSafeUrl('/refund/');

  var dateEl = root.getElementById('hsr-date');
  var classEl = root.getElementById('hsr-class');
  var cylEl = root.getElementById('hsr-cyls');
  var slotEl = root.getElementById('hsr-slot');
  var metaEl = root.getElementById('hsr-meta');
  var msgEl = root.getElementById('hsr-msg');
  var formEl = root.getElementById('hsr-form');

  var today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  if (dateEl) {
    dateEl.value = today;
    dateEl.min = today;
  }

  function loadQuotas() {
    var reqCyl = Math.min(12, Math.max(1, Number((cylEl && cylEl.value) || (classEl.value === 'CAR' ? 1 : 4))));
    var url =
      baseUrl +
      '/api/booking/reserve-slot/?stationId=' +
      encodeURIComponent(stationId) +
      '&date=' +
      encodeURIComponent(dateEl.value) +
      '&cylinderCount=' +
      encodeURIComponent(String(reqCyl));
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (res) {
        var d = res.data;
        if (!d || !d.station) {
          metaEl.textContent = 'Station currently unavailable.';
          return;
        }
        var carTariffText = d.station.carStationTariffInr != null ? '₹' + d.station.carStationTariffInr : 'Call station for tariff';
        var truckTariffText =
          d.station.truckStationTariffPerCylInr != null
            ? '₹' + d.station.truckStationTariffPerCylInr + '/cyl'
            : carTariffText;
        metaEl.textContent =
          d.station.name +
          ' (PESO: ' + (d.station.pesoLicenseNo || 'Pending') + ') • Gate Car: ' + carTariffText +
          ' | Truck: ' + truckTariffText;
        var slots = (d.slots || []).filter(function (s) {
          return (
            s.isAvailable &&
            (s.vehicleClass === 'ANY' || s.vehicleClass === classEl.value) &&
            Number(s.remainingCylinders || 0) >= reqCyl
          );
        });
        slotEl.textContent = '';
        if (!slots.length) {
          var emptyOpt = document.createElement('option');
          emptyOpt.value = '';
          emptyOpt.textContent = 'No open slots on this date';
          slotEl.appendChild(emptyOpt);
          return;
        }
        slots.forEach(function (s) {
          var opt = document.createElement('option');
          opt.value = String(s.slotCode || '');
          opt.textContent = String(s.slotStartTime || '') + '-' + String(s.slotEndTime || '') + ' (' + String(s.remainingVehicles ?? 0) + ' left)';
          slotEl.appendChild(opt);
        });
      })
      .catch(function () {
        metaEl.textContent = 'Unable to connect to HSR booking server.';
      });
  }

  loadQuotas();
  dateEl.addEventListener('change', loadQuotas);
  classEl.addEventListener('change', function () {
    if (cylEl) {
      cylEl.value = classEl.value === 'TRUCK_BUS' ? '4' : '1';
    }
    loadQuotas();
  });
  if (cylEl) {
    cylEl.addEventListener('change', loadQuotas);
  }

  formEl.addEventListener('submit', function (e) {
    e.preventDefault();
    msgEl.style.display = 'block';
    var rawCylCount = Number((cylEl && cylEl.value) || (classEl.value === 'CAR' ? 1 : 4));
    if (!Number.isFinite(rawCylCount) || rawCylCount < 1 || rawCylCount > 6) {
      msgEl.textContent = '';
      if (rawCylCount > 6) {
        msgEl.appendChild(document.createTextNode('Self-service embed supports 1–6 cylinders. For 7–12 cylinders, book via '));
        var link = document.createElement('a');
        link.href = buildSafeUrl('/#fleets');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'HSR Fleet Concierge';
        msgEl.appendChild(link);
        msgEl.appendChild(document.createTextNode(' or phone.'));
      } else {
        msgEl.textContent = 'Please choose between 1 and 6 cylinders.';
      }
      return;
    }
    var cylCount = Math.round(rawCylCount);
    msgEl.textContent = 'Reserving slot...';
    fetch(baseUrl + '/api/booking/reserve-slot/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stationId: stationId,
        slotDate: dateEl.value,
        slotCode: slotEl.value,
        vehicleClass: classEl.value,
        bookedCylinderCount: cylCount,
        vehicleRegistration: root.getElementById('hsr-reg').value.trim().toUpperCase(),
        customerName: (root.getElementById('hsr-name').value || '').trim() || null,
        customerMobile: (root.getElementById('hsr-mobile').value || '').trim() || null,
        bookingSource: 'EMBED_WIDGET',
        acceptedDisclosures: root.getElementById('hsr-terms').checked
      })
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) {
          msgEl.textContent = (res.j && res.j.error && res.j.error.message) || 'Slot reservation failed.';
          return;
        }
        var d = res.j.data;
        var statusPrefix =
          d.status === 'CONFIRMED'
            ? 'Confirmed! Ref: '
            : 'Held (' + d.status + ') — Pay HSR Fee to Confirm. Ref: ';
        var gateChargeText =
          d.stationPayableInr != null
            ? '₹' + String(d.stationPayableInr)
            : String(d.stationPayableDisplay || 'Confirm directly with station');
        var text =
          statusPrefix +
          String(d.bookingId || '') +
          ' | Gate: ' +
          gateChargeText +
          ' + Fee: ₹' +
          String(d.platformFeeInr ?? 0);
        msgEl.textContent = '';
        var summaryDiv = document.createElement('div');
        summaryDiv.textContent = text;
        msgEl.appendChild(summaryDiv);
        if (isSafeDataImage(d.upiQrDataUrl)) {
          var qrImg = document.createElement('img');
          qrImg.src = d.upiQrDataUrl.trim();
          qrImg.alt = 'UPI QR';
          qrImg.width = 140;
          qrImg.height = 140;
          qrImg.style.cssText = 'margin-top:8px;display:block;border-radius:6px';
          msgEl.appendChild(qrImg);
        }
      })
      .catch(function () {
        msgEl.textContent = 'Network error submitting widget reservation.';
      });
  });
})();
