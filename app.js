/* Short-Pay Ledger — vanilla JS, no build step.
   Sections: config/theme/routing · CSV parsing · check engine · results UI ·
   appeal packet · data layer (localStorage or Supabase) · dashboard · auth. */
(function () {
  "use strict";

  var CFG = window.SPL_CONFIG || {};
  var WHOP_CHECKOUT = CFG.WHOP_CHECKOUT || "https://whop.com/checkout/plan_Jfq5uCfizpfvP";
  var SUPABASE_READY = Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  var LOCAL_KEY = "spl_local_v1";

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(n) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    return v.toLocaleString("en-US", {
      style: "currency", currency: "USD",
      minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
      maximumFractionDigits: 2
    });
  }
  function uid() {
    return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
  }
  function todayLabel() {
    return new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  }

  /* ---------------- Theme ---------------- */
  var themeToggle = $("#themeToggle");
  function syncThemeButton() {
    var dark = document.documentElement.getAttribute("data-theme") === "dark";
    themeToggle.setAttribute("aria-pressed", String(!dark));
    themeToggle.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  }
  themeToggle.addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("spl_theme", next); } catch (e) { /* ignore */ }
    syncThemeButton();
  });
  syncThemeButton();

  /* ---------------- Whop links from config ---------------- */
  $$("[data-whop]").forEach(function (a) { a.href = WHOP_CHECKOUT; });
  if (CFG.WHOP_PRODUCT) $$("[data-whop-product]").forEach(function (a) { a.href = CFG.WHOP_PRODUCT; });

  /* ---------------- Routing (hash) ---------------- */
  var views = { landing: $("#view-landing"), app: $("#view-app"), privacy: $("#view-privacy"), terms: $("#view-terms") };
  var currentView = "landing";
  function showView(name) {
    currentView = name;
    Object.keys(views).forEach(function (k) { views[k].hidden = k !== name; });
    window.scrollTo(0, 0);
    observeReveals();
  }
  function route() {
    var h = window.location.hash || "#/";
    if (h === "#/app") { showView("app"); onEnterApp(); }
    else if (h === "#/privacy") showView("privacy");
    else if (h === "#/terms") showView("terms");
    else if (h === "#/" || h === "#" || h === "") showView("landing");
    else if (h.charAt(1) !== "/") {
      // In-page anchor on the landing page, e.g. #checker
      showView("landing");
      var el = document.getElementById(h.slice(1));
      if (el) setTimeout(function () { el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 30);
    } else showView("landing");
  }
  window.addEventListener("hashchange", route);

  function scrollToId(id) {
    if (currentView !== "landing") {
      window.location.hash = "#/";
      setTimeout(function () {
        var el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    } else {
      var el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
  $$("[data-scroll]").forEach(function (el) {
    el.addEventListener("click", function (ev) {
      ev.preventDefault();
      scrollToId(el.getAttribute("data-scroll"));
      if (el.hasAttribute("data-open-files")) setCheckerMode("files");
    });
  });

  /* ---------------- Scroll reveals (once) ---------------- */
  var revealObserver = null;
  function observeReveals() {
    if (!("IntersectionObserver" in window)) {
      $$(".reveal").forEach(function (el) { el.classList.add("in"); });
      return;
    }
    if (!revealObserver) {
      revealObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            revealObserver.unobserve(entry.target);
          }
        });
      }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    }
    $$(".reveal:not(.in)").forEach(function (el) { revealObserver.observe(el); });
  }

  /* ---------------- CSV parsing (in-browser only) ---------------- */
  function parseCsvText(text) {
    text = String(text || "").replace(/^﻿/, "");
    if (!text.trim()) throw new Error("That file is empty.");
    var firstLine = text.split(/\r\n|\r|\n/)[0] || "";
    var delimiter = ",";
    if (firstLine.indexOf("\t") !== -1) delimiter = "\t";
    else if (firstLine.split(";").length > firstLine.split(",").length) delimiter = ";";

    var rows = [], row = [], field = "", inQuotes = false, i, c;
    for (i = 0; i < text.length; i++) {
      c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += c;
      } else if (c === '"') inQuotes = true;
      else if (c === delimiter) { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        if (row.some(function (v) { return v.trim() !== ""; })) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some(function (v) { return v.trim() !== ""; })) rows.push(row);
    if (rows.length < 2) throw new Error("We need a header row plus at least one claim row.");

    var headers = rows[0].map(function (h) { return h.trim(); });
    return rows.slice(1).map(function (r) {
      var obj = {};
      headers.forEach(function (h, idx) { obj[h] = (r[idx] == null ? "" : String(r[idx])).trim(); });
      return obj;
    });
  }

  function normKey(k) { return String(k).toLowerCase().replace(/[^a-z0-9]/g, ""); }
  function pick(row, aliases) {
    var keys = Object.keys(row);
    for (var a = 0; a < aliases.length; a++) {
      for (var i = 0; i < keys.length; i++) {
        if (normKey(keys[i]) === aliases[a]) return row[keys[i]];
      }
    }
    return "";
  }
  function hasColumn(rows, aliases) {
    if (!rows.length) return false;
    return pick(rows[0], aliases) !== "" || Object.keys(rows[0]).some(function (k) {
      return aliases.indexOf(normKey(k)) !== -1;
    });
  }
  function parseMoney(v) {
    if (v == null || v === "") return NaN;
    var s = String(v).trim();
    var neg = /^\(.*\)$/.test(s);
    s = s.replace(/[$,\s()]/g, "");
    var n = parseFloat(s);
    if (isNaN(n)) return NaN;
    return neg ? -n : n;
  }

  var CLAIM_ALIASES = ["claimid", "claim", "id", "claimnumber", "claimno", "jobid", "job", "invoicenumber", "invoice", "referencenumber", "reference", "dispatchid"];
  var PAYER_ALIASES = ["payer", "tpa", "insurer", "insurance", "insurancecompany", "carrier", "company", "paidby"];
  var BILLED_ALIASES = ["billed", "amountbilled", "billedamount", "totalbilled", "invoiceamount", "billamount", "charges", "total", "amount"];
  var DED_ALIASES = ["deductible", "ded", "deductibleamount", "customerdeductible", "customerded"];
  var PAID_ALIASES = ["paid", "amountpaid", "paidamount", "totalpaid", "payment", "paymentamount", "checkamount", "amount", "total"];
  var REASON_ALIASES = ["reason", "reasoncode", "adjustmentreason", "denialreason", "explanation", "notes", "note", "comment"];

  function normalizeBilled(rows) {
    if (!hasColumn(rows, CLAIM_ALIASES)) throw new Error("The billed file needs a claim_id column so we can match payments to jobs.");
    if (!hasColumn(rows, BILLED_ALIASES)) throw new Error("The billed file needs a billed amount column (for example: billed or amount_billed).");
    var out = [], skipped = 0;
    rows.forEach(function (r) {
      var claimId = pick(r, CLAIM_ALIASES);
      var billed = parseMoney(pick(r, BILLED_ALIASES));
      if (!claimId || isNaN(billed)) { skipped++; return; }
      var ded = parseMoney(pick(r, DED_ALIASES));
      out.push({
        claimId: claimId,
        payer: pick(r, PAYER_ALIASES) || "—",
        billed: billed,
        deductible: isNaN(ded) ? 0 : ded
      });
    });
    if (!out.length) throw new Error("No usable rows in the billed file. Check the claim_id and billed columns.");
    return { rows: out, skipped: skipped };
  }

  function normalizePaid(rows) {
    if (!hasColumn(rows, CLAIM_ALIASES)) throw new Error("The paid file needs a claim_id column so we can match payments to jobs.");
    if (!hasColumn(rows, PAID_ALIASES)) throw new Error("The paid file needs a paid amount column (for example: paid or amount_paid).");
    var out = [], skipped = 0;
    rows.forEach(function (r) {
      var claimId = pick(r, CLAIM_ALIASES);
      var paid = parseMoney(pick(r, PAID_ALIASES));
      if (!claimId || isNaN(paid)) { skipped++; return; }
      out.push({ claimId: claimId, paid: paid, reasonRaw: pick(r, REASON_ALIASES) || "" });
    });
    if (!out.length) throw new Error("No usable rows in the paid file. Check the claim_id and paid columns.");
    return { rows: out, skipped: skipped };
  }

  /* ---------------- Check engine ---------------- */
  function classifyReason(row) {
    if (row.owed <= 0) return "Paid in full";
    if (row.paid <= 0) return "Never paid";
    var raw = (row.reasonRaw || "").toLowerCase();
    if (/calibr|adas|recal/.test(raw)) return "Calibration not paid";
    if (/oem|nags|aftermarket|lkq|part/.test(raw)) return "OEM corrected to NAGS";
    if (/deduct/.test(raw)) return "Deductible wrong";
    if (row.reasonRaw && row.reasonRaw.trim()) return row.reasonRaw.trim().slice(0, 48);
    return "Short-paid — no reason given";
  }

  function runCheckEngine(billedRows, paidRows) {
    // Merge duplicate billed rows per claim; sum multiple payments per claim.
    var billedMap = {}, order = [];
    billedRows.forEach(function (r) {
      if (!billedMap[r.claimId]) {
        billedMap[r.claimId] = { claimId: r.claimId, payer: r.payer, billed: 0, deductible: 0 };
        order.push(r.claimId);
      }
      billedMap[r.claimId].billed += r.billed;
      billedMap[r.claimId].deductible += r.deductible;
      if (billedMap[r.claimId].payer === "—" && r.payer !== "—") billedMap[r.claimId].payer = r.payer;
    });
    var paidMap = {}, unmatchedPaid = 0;
    paidRows.forEach(function (r) {
      if (!paidMap[r.claimId]) paidMap[r.claimId] = { paid: 0, reasonRaw: "" };
      paidMap[r.claimId].paid += r.paid;
      if (!paidMap[r.claimId].reasonRaw && r.reasonRaw) paidMap[r.claimId].reasonRaw = r.reasonRaw;
      if (!billedMap[r.claimId]) unmatchedPaid++;
    });

    var rows = order.map(function (id) {
      var b = billedMap[id];
      var p = paidMap[id] || { paid: 0, reasonRaw: "" };
      var due = Math.round((b.billed - b.deductible) * 100) / 100;
      var paid = Math.round(p.paid * 100) / 100;
      var row = {
        claimId: b.claimId, payer: b.payer,
        billed: Math.round(b.billed * 100) / 100,
        deductible: Math.round(b.deductible * 100) / 100,
        due: due, paid: paid,
        owed: Math.max(Math.round((due - paid) * 100) / 100, 0),
        reasonRaw: p.reasonRaw || ""
      };
      row.reason = classifyReason(row);
      row.flagged = row.owed > 0;
      return row;
    });
    rows.sort(function (a, b) { return b.owed - a.owed || a.claimId.localeCompare(b.claimId); });

    var totals = { billed: 0, due: 0, paid: 0, owed: 0, flagged: 0, jobs: rows.length };
    rows.forEach(function (r) {
      totals.billed += r.billed; totals.due += r.due;
      totals.paid += r.paid; totals.owed += r.owed;
      if (r.flagged) totals.flagged++;
    });
    ["billed", "due", "paid", "owed"].forEach(function (k) { totals[k] = Math.round(totals[k] * 100) / 100; });
    return { rows: rows, totals: totals, unmatchedPaid: unmatchedPaid };
  }

  /* Sample month: 12 jobs, $11,140 billed, $9,190 due, $6,460 paid,
     $2,730 owed, 7 of 12 flagged. */
  var SAMPLE_BILLED = [
    { claimId: "A-1042", payer: "Safelite Solutions", billed: 1240, deductible: 250 },
    { claimId: "A-1057", payer: "Lynx Services", billed: 980, deductible: 0 },
    { claimId: "A-1061", payer: "Safelite Solutions", billed: 1450, deductible: 500 },
    { claimId: "A-1074", payer: "HSG", billed: 760, deductible: 250 },
    { claimId: "A-1080", payer: "Lynx Services", billed: 1320, deductible: 0 },
    { claimId: "A-1093", payer: "Safelite Solutions", billed: 890, deductible: 250 },
    { claimId: "A-1101", payer: "HSG", billed: 610, deductible: 0 },
    { claimId: "A-1115", payer: "Lynx Services", billed: 940, deductible: 250 },
    { claimId: "A-1120", payer: "Safelite Solutions", billed: 720, deductible: 0 },
    { claimId: "A-1133", payer: "HSG", billed: 860, deductible: 250 },
    { claimId: "A-1148", payer: "Lynx Services", billed: 650, deductible: 0 },
    { claimId: "A-1152", payer: "Safelite Solutions", billed: 720, deductible: 200 }
  ];
  var SAMPLE_PAID = [
    { claimId: "A-1042", paid: 640, reasonRaw: "OEM part corrected to NAGS pricing" },
    { claimId: "A-1057", paid: 620, reasonRaw: "Calibration line not paid" },
    { claimId: "A-1074", paid: 410, reasonRaw: "Deductible applied twice" },
    { claimId: "A-1080", paid: 840, reasonRaw: "OEM corrected to NAGS" },
    { claimId: "A-1093", paid: 390, reasonRaw: "ADAS calibration denied" },
    { claimId: "A-1101", paid: 370, reasonRaw: "" },
    { claimId: "A-1115", paid: 690, reasonRaw: "" },
    { claimId: "A-1120", paid: 720, reasonRaw: "" },
    { claimId: "A-1133", paid: 610, reasonRaw: "" },
    { claimId: "A-1148", paid: 650, reasonRaw: "" },
    { claimId: "A-1152", paid: 520, reasonRaw: "" }
    // A-1061 has no payment row at all: never paid.
  ];

  /* ---------------- Results UI ---------------- */
  // contexts: sample | files | dash — each keeps its own result + selection.
  var contexts = {
    sample: { result: null, selected: -1, showAll: false, container: null },
    files: { result: null, selected: -1, showAll: false, container: null },
    dash: { result: null, selected: -1, showAll: false, container: null }
  };
  var activeCheckerMode = "sample";

  function totalsHtml(result) {
    var t = result.totals;
    return '<div class="totals" role="group" aria-label="Check totals">' +
      '<div class="total-cell owed-cell"><div class="total-label">Still owed to you</div>' +
        '<div class="total-value">' + money(t.owed) + '</div>' +
        '<div class="total-sub">' + t.flagged + " of " + t.jobs + " jobs short-paid</div></div>" +
      '<div class="total-cell"><div class="total-label">Billed</div><div class="total-value">' + money(t.billed) + "</div></div>" +
      '<div class="total-cell"><div class="total-label">Due after deductibles</div><div class="total-value">' + money(t.due) + "</div></div>" +
      '<div class="total-cell"><div class="total-label">Paid</div><div class="total-value">' + money(t.paid) + "</div></div>" +
      "</div>";
  }

  function renderResults(ctxName) {
    var ctx = contexts[ctxName];
    var box = ctx.container;
    if (!box) return;
    if (!ctx.result) { box.innerHTML = ""; return; }
    var result = ctx.result, t = result.totals;
    var visible = ctx.showAll ? result.rows : result.rows.slice(0, 5);
    var html = totalsHtml(result);
    html += '<div class="results-wrap"><div class="results-head">' +
      "<h3>" + (t.flagged ? "Flagged claims first" : "All claims") + "</h3>" +
      '<span class="flag-count">' + t.flagged + " flagged · " + t.jobs + " jobs checked</span>";
    if (result.rows.length > 5) {
      html += '<button type="button" class="text-btn" data-action="toggle-all" data-ctx="' + ctxName + '" aria-expanded="' + ctx.showAll + '">' +
        (ctx.showAll ? "Show top 5" : "Show all " + result.rows.length) + "</button>";
    }
    html += "</div>";
    if (result.unmatchedPaid) {
      html += '<p class="flag-count" style="margin-bottom:10px">' + result.unmatchedPaid +
        " payment row(s) had a claim ID that is not in your billed file, so they were left out.</p>";
    }
    html += '<div class="table-scroll"><table class="claims" aria-label="Claims checked">' +
      "<thead><tr><th scope=\"col\">Claim</th><th scope=\"col\">Payer</th>" +
      '<th scope="col" class="num">Billed</th><th scope="col" class="num">Due</th>' +
      '<th scope="col" class="num">Paid</th><th scope="col" class="num">Owed</th>' +
      '<th scope="col">What happened</th><th scope="col"><span class="row-hint">Appeal</span></th></tr></thead><tbody>';
    visible.forEach(function (r) {
      var idx = result.rows.indexOf(r);
      html += '<tr data-action="select-row" data-ctx="' + ctxName + '" data-idx="' + idx + '" tabindex="0" ' +
        'aria-selected="' + (idx === ctx.selected) + '" class="' + (idx === ctx.selected ? "is-selected" : "") + '">' +
        '<td class="claim-id">' + esc(r.claimId) + "</td>" +
        '<td class="payer">' + esc(r.payer) + "</td>" +
        '<td class="num">' + money(r.billed) + "</td>" +
        '<td class="num">' + money(r.due) + "</td>" +
        '<td class="num">' + money(r.paid) + "</td>" +
        (r.flagged ? '<td class="owed-val">' + money(r.owed) + "</td>"
                   : '<td class="paid-full">—</td>') +
        '<td><span class="reason-chip' + (r.flagged ? "" : " clean") + '">' + esc(r.reason) + "</span></td>" +
        '<td>' + (r.flagged ? '<span class="row-hint">View packet →</span>' : "") + "</td></tr>";
    });
    html += "</tbody></table></div>";
    if (!ctx.showAll && result.rows.length > 5) {
      html += '<p class="row-hint" style="margin-top:10px">Showing the 5 biggest gaps. ' +
        '<button type="button" class="text-btn" data-action="toggle-all" data-ctx="' + ctxName + '">Show all ' + result.rows.length + " jobs</button></p>";
    }
    if (t.owed === 0) {
      html += '<div class="empty-state" style="margin:16px 0 0"><strong>Nothing owed. Paid in full.</strong>' +
        "Every claim in this check paid what was due. That is how it should look every month.</div>";
    }
    html += "</div>";
    box.innerHTML = html;
  }

  function renderError(box, message) {
    box.innerHTML = '<div class="empty-state error-state"><strong>That check could not run.</strong>' + esc(message) + "</div>";
  }

  function selectRow(ctxName, idx, scrollToPacket) {
    var ctx = contexts[ctxName];
    if (!ctx.result || !ctx.result.rows[idx]) return;
    ctx.selected = idx;
    if (idx >= 5) ctx.showAll = true;
    renderResults(ctxName);
    var row = ctx.result.rows[idx];
    if (row.flagged) showPacket(row, ctxName === "dash" ? "app" : "landing", scrollToPacket);
  }

  document.addEventListener("click", function (ev) {
    var el = ev.target.closest ? ev.target.closest("[data-action]") : null;
    if (!el) return;
    var action = el.getAttribute("data-action");
    var ctxName = el.getAttribute("data-ctx");
    if (action === "toggle-all") {
      contexts[ctxName].showAll = !contexts[ctxName].showAll;
      renderResults(ctxName);
    } else if (action === "select-row") {
      selectRow(ctxName, Number(el.getAttribute("data-idx")), true);
    }
  });
  document.addEventListener("keydown", function (ev) {
    var target = ev.target;
    var typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" || target.isContentEditable);
    if (typing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === "Enter" && target && target.getAttribute && target.getAttribute("data-action") === "select-row") {
      selectRow(target.getAttribute("data-ctx"), Number(target.getAttribute("data-idx")), true);
      return;
    }
    if (ev.key !== "j" && ev.key !== "k") return;
    var ctxName = currentView === "app" ? "dash" : activeCheckerMode;
    var ctx = contexts[ctxName];
    if (!ctx.result || !ctx.result.rows.length) return;
    var next = ctx.selected + (ev.key === "j" ? 1 : -1);
    next = Math.max(0, Math.min(ctx.result.rows.length - 1, next));
    ev.preventDefault();
    selectRow(ctxName, next, false);
  });

  /* ---------------- Appeal packet ---------------- */
  var packetSection = $("#packetSection");
  var packetBody = $("#packetBody");
  var packetStatus = $("#packetStatus");
  var currentPacket = { text: "", claimId: "" };

  function shopNameForPacket() {
    var saved = (dataState.shopName || "").trim();
    return saved || "[Your shop name]";
  }

  function buildPacket(row) {
    var lines = [
      "APPEAL — SHORT PAYMENT ON CLAIM " + row.claimId,
      "",
      "Date: " + todayLabel(),
      "From: " + shopNameForPacket(),
      "To: " + (row.payer && row.payer !== "—" ? row.payer : "[Payer name]") + " — claims / appeals",
      "Claim: " + row.claimId,
      "",
      "Hello,",
      "",
      "We are writing about claim " + row.claimId + ". The work is done, and the payment came up short. Here are the numbers:",
      "",
      "  Amount billed:            " + money(row.billed),
      "  Customer deductible:      " + money(row.deductible),
      "  Due from payer:           " + money(row.due),
      "  Amount paid:              " + money(row.paid),
      "  Still owed:               " + money(row.owed),
      "",
      "What happened: " + row.reason + ".",
      ""
    ];
    if (/OEM corrected/.test(row.reason)) {
      lines.push("OEM glass was approved for this job. The payment was then priced as NAGS instead. Please pay the difference between the approved OEM price and what was paid.");
    } else if (/Calibration/.test(row.reason)) {
      lines.push("Calibration was completed on this job and billed. It was not paid. Please pay the calibration line in full.");
    } else if (/Deductible/.test(row.reason)) {
      lines.push("The deductible was taken off more than once, or taken at the wrong amount. The customer deductible on this claim is " + money(row.deductible) + ". Please correct it and pay the difference.");
    } else if (/Never paid/.test(row.reason)) {
      lines.push("We have no payment on file for this claim at all. Please pay the full amount due, or tell us where the payment was sent.");
    } else {
      lines.push("The payment is less than the amount due, with no clear reason given. Please review the claim and pay the difference, or explain the reduction in writing.");
    }
    lines = lines.concat([
      "",
      "Please review this claim and pay the " + money(row.owed) + " still owed. If you believe the payment is correct, please tell us why in writing so we can close it out.",
      "",
      "Attached:",
      "  - Our invoice for claim " + row.claimId,
      "  - The job approval / authorization",
      "  - Proof of calibration, where it applies",
      "",
      "Thank you,",
      "[Your name]",
      shopNameForPacket(),
      "[Your phone] · [Your email]"
    ]);
    return lines.join("\n");
  }

  function showPacket(row, mount, scroll) {
    currentPacket = { text: buildPacket(row), claimId: row.claimId };
    packetBody.textContent = currentPacket.text;
    $("#packetHeading").textContent = "Claim " + row.claimId + " — " + money(row.owed) + " owed";
    packetStatus.textContent = "";
    // Move the packet card into the view the user is looking at.
    if (mount === "app") {
      var dash = $("#dashboard");
      dash.insertBefore(packetSection, dash.children[1] || null);
    } else {
      var landing = $("#view-landing");
      var checker = $("#checker");
      landing.insertBefore(packetSection, checker.nextSibling);
    }
    packetSection.hidden = false;
    if (scroll) packetSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  $("#packetCopy").addEventListener("click", function () {
    function done() { packetStatus.textContent = "Copied. Paste it into an email to the payer, and attach your invoice and approval."; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(currentPacket.text).then(done, function () {
        packetStatus.textContent = "Copy did not work in this browser. Select the text above and copy it by hand.";
      });
    } else {
      packetBody.focus();
      packetStatus.textContent = "Select the text above and copy it by hand.";
    }
  });
  $("#packetDownload").addEventListener("click", function () {
    downloadText("appeal-" + currentPacket.claimId + ".txt", currentPacket.text);
    packetStatus.textContent = "Downloaded appeal-" + currentPacket.claimId + ".txt";
  });
  $("#packetPrint").addEventListener("click", function () {
    var area = $("#printArea");
    area.innerHTML = "";
    var pre = document.createElement("pre");
    pre.textContent = currentPacket.text;
    area.appendChild(pre);
    window.print();
  });

  function downloadText(filename, text) {
    var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* ---------------- Checker modes + file inputs ---------------- */
  function setCheckerMode(mode) {
    activeCheckerMode = mode;
    var sample = mode === "sample";
    $("#tabSample").classList.toggle("is-active", sample);
    $("#tabFiles").classList.toggle("is-active", !sample);
    $("#tabSample").setAttribute("aria-selected", String(sample));
    $("#tabFiles").setAttribute("aria-selected", String(!sample));
    $("#panelSample").hidden = !sample;
    $("#panelFiles").hidden = sample;
  }
  $("#tabSample").addEventListener("click", function () { setCheckerMode("sample"); });
  $("#tabFiles").addEventListener("click", function () { setCheckerMode("files"); });

  // Parsed uploads per surface: files (landing) and dash (dashboard).
  var uploads = {
    files: { billed: null, paid: null },
    dash: { billed: null, paid: null }
  };

  function wireFileInput(inputId, statusId, surface, kind, runBtnId) {
    var input = document.getElementById(inputId);
    var status = document.getElementById(statusId);
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      uploads[surface][kind] = null;
      updateRunButton(surface, runBtnId);
      if (!file) { status.textContent = "No file yet."; status.classList.remove("error"); return; }
      status.classList.remove("error");
      status.textContent = "Reading " + file.name + "…";
      file.text().then(function (text) {
        try {
          var parsed = kind === "billed" ? normalizeBilled(parseCsvText(text)) : normalizePaid(parseCsvText(text));
          uploads[surface][kind] = parsed;
          status.textContent = file.name + " — " + parsed.rows.length + " rows ready" +
            (parsed.skipped ? " (" + parsed.skipped + " row(s) skipped: missing claim ID or amount)" : "") + ".";
          var box = input.closest(".upload-box");
          if (box) box.classList.add("has-file");
        } catch (err) {
          status.textContent = err.message;
          status.classList.add("error");
        }
        updateRunButton(surface, runBtnId);
      }).catch(function () {
        status.textContent = "That file could not be read. Try a plain CSV export.";
        status.classList.add("error");
        updateRunButton(surface, runBtnId);
      });
    });
  }
  function updateRunButton(surface, runBtnId) {
    var btn = document.getElementById(runBtnId);
    if (btn) btn.disabled = !(uploads[surface].billed && uploads[surface].paid);
  }

  contexts.sample.container = $("#sampleResults");
  contexts.files.container = $("#filesResults");
  contexts.dash.container = $("#dashResults");

  // Sample runs on load so the hero window shows real numbers.
  contexts.sample.result = runCheckEngine(SAMPLE_BILLED, SAMPLE_PAID);
  contexts.sample.selected = 0;
  renderResults("sample");

  wireFileInput("billedFile", "billedStatus", "files", "billed", "runCheckBtn");
  wireFileInput("paidFile", "paidStatus", "files", "paid", "runCheckBtn");
  wireFileInput("dashBilledFile", "dashBilledStatus", "dash", "billed", "dashRunBtn");
  wireFileInput("dashPaidFile", "dashPaidStatus", "dash", "paid", "dashRunBtn");

  $("#runCheckBtn").addEventListener("click", function () {
    var up = uploads.files;
    if (!up.billed || !up.paid) return;
    try {
      contexts.files.result = runCheckEngine(up.billed.rows, up.paid.rows);
      contexts.files.selected = contexts.files.result.totals.flagged ? 0 : -1;
      contexts.files.showAll = false;
      renderResults("files");
      if (contexts.files.selected >= 0) {
        showPacket(contexts.files.result.rows[0], "landing", false);
      }
    } catch (err) {
      renderError(contexts.files.container, err.message);
    }
  });
  $("#clearFilesBtn").addEventListener("click", function () {
    uploads.files = { billed: null, paid: null };
    ["billedFile", "paidFile"].forEach(function (id) { document.getElementById(id).value = ""; });
    ["billedStatus", "paidStatus"].forEach(function (id) {
      var s = document.getElementById(id);
      s.textContent = "No file yet."; s.classList.remove("error");
    });
    $$("#panelFiles .upload-box").forEach(function (b) { b.classList.remove("has-file"); });
    contexts.files.result = null; contexts.files.selected = -1;
    renderResults("files");
    updateRunButton("files", "runCheckBtn");
  });

  $("#dlBilledTemplate").addEventListener("click", function () {
    downloadText("billed-template.csv",
      "claim_id,payer,billed,deductible\n" +
      "A-1001,Safelite Solutions,1240,250\n" +
      "A-1002,Lynx Services,980,0\n");
  });
  $("#dlPaidTemplate").addEventListener("click", function () {
    downloadText("paid-template.csv",
      "claim_id,paid,reason\n" +
      "A-1001,640,OEM corrected to NAGS\n" +
      "A-1002,620,Calibration not paid\n");
  });

  /* ---------------- Data layer: local mode or Supabase ----------------
     Local mode (config empty): checks/appeals save to this browser only.
     We never pretend a server exists. Supabase mode: magic-link sign-in,
     owner-scoped rows in shops / checks / short_pays (see README). */
  var supabaseClient = null;
  var dataState = {
    mode: SUPABASE_READY ? "supabase" : "local",
    user: null, shopId: null, shopName: "",
    checks: [], shortPays: [], loaded: false
  };
  if (SUPABASE_READY && !(window.supabase && window.supabase.createClient)) {
    dataState.mode = "unavailable";
  }

  function localLoad() {
    try {
      var raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return { shopName: "", checks: [], shortPays: [] };
      var parsed = JSON.parse(raw);
      return {
        shopName: parsed.shopName || "",
        checks: Array.isArray(parsed.checks) ? parsed.checks : [],
        shortPays: Array.isArray(parsed.shortPays) ? parsed.shortPays : []
      };
    } catch (e) { return { shopName: "", checks: [], shortPays: [] }; }
  }
  function localPersist() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({
        shopName: dataState.shopName, checks: dataState.checks, shortPays: dataState.shortPays
      }));
    } catch (e) { /* storage full/blocked: dashboard still works for the session */ }
  }

  function loadDashboardData() {
    if (dataState.mode === "local") {
      var local = localLoad();
      dataState.shopName = local.shopName;
      dataState.checks = local.checks;
      dataState.shortPays = local.shortPays;
      dataState.loaded = true;
      renderDashboard();
      return Promise.resolve();
    }
    if (dataState.mode !== "supabase" || !dataState.user) return Promise.resolve();
    return supabaseClient.from("shops").select("*").eq("owner_id", dataState.user.id)
      .order("created_at", { ascending: true }).limit(1)
      .then(function (res) {
        if (res.error) throw res.error;
        var shop = res.data && res.data[0];
        if (!shop) {
          dataState.shopId = null; dataState.shopName = "";
          dataState.checks = []; dataState.shortPays = []; dataState.loaded = true;
          renderDashboard();
          return null;
        }
        dataState.shopId = shop.id;
        dataState.shopName = shop.name || "";
        return Promise.all([
          supabaseClient.from("checks").select("*").eq("shop_id", shop.id).order("created_at", { ascending: false }),
          supabaseClient.from("short_pays").select("*").eq("shop_id", shop.id).order("created_at", { ascending: false })
        ]).then(function (pair) {
          if (pair[0].error) throw pair[0].error;
          if (pair[1].error) throw pair[1].error;
          dataState.checks = pair[0].data || [];
          dataState.shortPays = pair[1].data || [];
          dataState.loaded = true;
          renderDashboard();
        });
      })
      .catch(function (err) {
        $("#checksNote").textContent = "Could not load your saved checks: " + (err.message || err);
      });
  }

  function ensureShop() {
    if (dataState.shopId) return Promise.resolve(dataState.shopId);
    return supabaseClient.from("shops")
      .insert({ owner_id: dataState.user.id, name: (dataState.shopName || "").trim() || "My Auto Glass Shop" })
      .select().single()
      .then(function (res) {
        if (res.error) throw res.error;
        dataState.shopId = res.data.id;
        return dataState.shopId;
      });
  }

  function saveCheck(result, periodLabel) {
    var t = result.totals;
    var checkRow = {
      period_label: periodLabel || "Untitled check",
      billed_total: t.billed, due_total: t.due, paid_total: t.paid,
      owed_total: t.owed, flagged_count: t.flagged, job_count: t.jobs
    };
    var flagged = result.rows.filter(function (r) { return r.flagged; });

    if (dataState.mode === "local") {
      var checkId = uid();
      dataState.checks.unshift(Object.assign({ id: checkId, created_at: new Date().toISOString() }, checkRow));
      flagged.forEach(function (r) {
        dataState.shortPays.unshift({
          id: uid(), check_id: checkId, claim_id: r.claimId, payer: r.payer,
          billed: r.billed, due: r.due, paid: r.paid, owed: r.owed, reason: r.reason,
          status: "pending", deadline: null, recovered_amount: 0, notes: "",
          created_at: new Date().toISOString()
        });
      });
      localPersist();
      renderDashboard();
      return Promise.resolve();
    }

    return ensureShop().then(function (shopId) {
      return supabaseClient.from("checks")
        .insert(Object.assign({ shop_id: shopId }, checkRow)).select().single()
        .then(function (res) {
          if (res.error) throw res.error;
          if (!flagged.length) return null;
          var rows = flagged.map(function (r) {
            return {
              check_id: res.data.id, shop_id: shopId, claim_id: r.claimId, payer: r.payer,
              billed: r.billed, due: r.due, paid: r.paid, owed: r.owed, reason: r.reason,
              status: "pending", recovered_amount: 0
            };
          });
          return supabaseClient.from("short_pays").insert(rows).then(function (res2) {
            if (res2.error) throw res2.error;
          });
        });
    }).then(loadDashboardData);
  }

  function updateShortPay(id, patch) {
    var sp = dataState.shortPays.filter(function (s) { return String(s.id) === String(id); })[0];
    if (sp) Object.assign(sp, patch);
    renderDashStats();
    if (dataState.mode === "local") { localPersist(); return Promise.resolve(); }
    return supabaseClient.from("short_pays").update(patch).eq("id", id)
      .then(function (res) { if (res.error) throw res.error; });
  }

  function saveShopName(name) {
    name = (name || "").trim();
    if (dataState.mode === "supabase" && !name) name = "My Auto Glass Shop";
    dataState.shopName = name;
    if (dataState.mode === "local") { localPersist(); return Promise.resolve(); }
    return ensureShop().then(function (shopId) {
      return supabaseClient.from("shops").update({ name: name }).eq("id", shopId)
        .then(function (res) { if (res.error) throw res.error; });
    });
  }

  function deleteAllData() {
    if (dataState.mode === "local") {
      dataState.checks = []; dataState.shortPays = []; dataState.shopName = "";
      try { localStorage.removeItem(LOCAL_KEY); } catch (e) { /* ignore */ }
      renderDashboard();
      return Promise.resolve();
    }
    var shopId = dataState.shopId;
    var chain = Promise.resolve();
    if (shopId) {
      chain = chain
        .then(function () { return supabaseClient.from("short_pays").delete().eq("shop_id", shopId); })
        .then(function () { return supabaseClient.from("checks").delete().eq("shop_id", shopId); });
    }
    return chain
      .then(function () { return supabaseClient.from("shops").delete().eq("owner_id", dataState.user.id); })
      .then(function (res) {
        if (res && res.error) throw res.error;
        dataState.shopId = null; dataState.shopName = "";
        dataState.checks = []; dataState.shortPays = [];
        renderDashboard();
      });
  }

  /* ---------------- Dashboard rendering ---------------- */
  function deadlineNote(deadline, status) {
    if (!deadline) return "No deadline set";
    var days = Math.ceil((new Date(deadline + "T12:00:00") - new Date()) / 86400000);
    if (status === "paid" || status === "denied") return "Deadline " + deadline;
    if (days < 0) return Math.abs(days) + " day(s) past deadline (" + deadline + ")";
    if (days === 0) return "Due today (" + deadline + ")";
    return days + " day(s) left (" + deadline + ")";
  }

  function renderDashStats() {
    var open = dataState.shortPays.filter(function (s) { return s.status === "pending" || s.status === "sent"; });
    var openOwed = open.reduce(function (sum, s) {
      return sum + Math.max((Number(s.owed) || 0) - (Number(s.recovered_amount) || 0), 0);
    }, 0);
    var recovered = dataState.shortPays.reduce(function (sum, s) { return sum + (Number(s.recovered_amount) || 0); }, 0);
    $("#dashStats").innerHTML =
      '<div class="stat-card"><div class="stat-label">Still owed (open)</div><div class="stat-value owed">' + money(openOwed) + '</div><div class="stat-sub">' + open.length + " open appeal(s)</div></div>" +
      '<div class="stat-card"><div class="stat-label">Recovered so far</div><div class="stat-value">' + money(recovered) + '</div><div class="stat-sub">Money that came back</div></div>' +
      '<div class="stat-card"><div class="stat-label">Checks saved</div><div class="stat-value">' + dataState.checks.length + '</div><div class="stat-sub">Periods you have checked</div></div>' +
      '<div class="stat-card"><div class="stat-label">Short-pays tracked</div><div class="stat-value">' + dataState.shortPays.length + '</div><div class="stat-sub">Flagged claims, all time</div></div>';
  }

  function renderDashboard() {
    renderDashStats();
    $("#shopName").value = dataState.shopName || "";
    $("#settingsEmail").textContent = dataState.mode === "local"
      ? "Local mode — no account, saved on this computer only"
      : (dataState.user ? dataState.user.email : "—");
    $("#checksNote").textContent = dataState.mode === "local"
      ? "Saved in this browser only."
      : "Saved to your account.";

    var checksBox = $("#checksList");
    if (!dataState.checks.length) {
      checksBox.innerHTML = '<p class="list-empty">No saved checks yet. Run a check above and save it — your history builds here, month by month.</p>';
    } else {
      checksBox.innerHTML = dataState.checks.map(function (c) {
        var when = c.created_at ? new Date(c.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
        return '<div class="check-row"><span class="check-period">' + esc(c.period_label) + "</span>" +
          '<span class="check-meta">' + esc(when) + " · " + c.job_count + " jobs · " + c.flagged_count + " flagged · billed " + money(c.billed_total) + " · paid " + money(c.paid_total) + "</span>" +
          '<span class="check-owed">' + money(c.owed_total) + " owed</span></div>";
      }).join("");
    }

    var spBox = $("#shortPaysList");
    if (!dataState.shortPays.length) {
      spBox.innerHTML = '<p class="list-empty">No short-pays tracked yet. When a saved check flags claims, they land here so you can work them one by one.</p>';
      return;
    }
    spBox.innerHTML = dataState.shortPays.map(function (s) {
      var urgent = s.deadline && (s.status === "pending" || s.status === "sent") &&
        Math.ceil((new Date(s.deadline + "T12:00:00") - new Date()) / 86400000) <= 7;
      var options = ["pending", "sent", "paid", "denied"].map(function (st) {
        return '<option value="' + st + '"' + (s.status === st ? " selected" : "") + ">" +
          st.charAt(0).toUpperCase() + st.slice(1) + "</option>";
      }).join("");
      return '<article class="sp-row" data-sp="' + esc(s.id) + '">' +
        '<div class="sp-top"><span class="sp-claim">' + esc(s.claim_id) + '</span>' +
        '<span class="sp-payer">' + esc(s.payer || "—") + '</span>' +
        '<span class="reason-chip">' + esc(s.reason || "Short-paid") + "</span>" +
        '<span class="sp-owed">' + money(s.owed) + " owed</span></div>" +
        '<p class="sp-nums">Billed ' + money(s.billed) + " · Due " + money(s.due) + " · Paid " + money(s.paid) + "</p>" +
        '<div class="sp-controls">' +
          '<div class="field"><label class="field-label" for="status-' + esc(s.id) + '">Status</label>' +
            '<select id="status-' + esc(s.id) + '" data-field="status" aria-label="Status for claim ' + esc(s.claim_id) + '">' + options + "</select></div>" +
          '<div class="field"><label class="field-label" for="deadline-' + esc(s.id) + '">Appeal deadline</label>' +
            '<input type="date" id="deadline-' + esc(s.id) + '" data-field="deadline" value="' + esc(s.deadline || "") + '" aria-label="Deadline for claim ' + esc(s.claim_id) + '">' +
            '<span class="deadline-note' + (urgent ? " urgent" : "") + '">' + esc(deadlineNote(s.deadline, s.status)) + "</span></div>" +
          '<div class="field"><label class="field-label" for="recovered-' + esc(s.id) + '">Recovered ($)</label>' +
            '<input type="number" id="recovered-' + esc(s.id) + '" data-field="recovered_amount" min="0" step="0.01" value="' + esc(s.recovered_amount || 0) + '" aria-label="Recovered amount for claim ' + esc(s.claim_id) + '"></div>' +
          '<div class="field grow"><label class="field-label" for="notes-' + esc(s.id) + '">Notes</label>' +
            '<input type="text" id="notes-' + esc(s.id) + '" data-field="notes" value="' + esc(s.notes || "") + '" placeholder="e.g. Sent to appeals 12/14" aria-label="Notes for claim ' + esc(s.claim_id) + '"></div>' +
          '<button type="button" class="btn btn-outline" data-sp-packet="' + esc(s.id) + '">Appeal packet</button>' +
          '<span class="sp-save-note" role="status"></span>' +
        "</div></article>";
    }).join("");
  }

  $("#shortPaysList").addEventListener("change", function (ev) {
    var field = ev.target.getAttribute && ev.target.getAttribute("data-field");
    if (!field) return;
    var rowEl = ev.target.closest("[data-sp]");
    var id = rowEl.getAttribute("data-sp");
    var value = ev.target.value;
    var patch = {};
    if (field === "recovered_amount") patch[field] = Math.max(parseFloat(value) || 0, 0);
    else if (field === "deadline") patch[field] = value || null;
    else patch[field] = value;
    var note = rowEl.querySelector(".sp-save-note");
    note.textContent = "Saving…";
    updateShortPay(id, patch).then(function () {
      note.textContent = "Saved.";
      if (field === "deadline" || field === "status") renderDashboard();
    }).catch(function (err) {
      note.textContent = "Could not save: " + (err.message || err);
    });
  });
  $("#shortPaysList").addEventListener("click", function (ev) {
    var btn = ev.target.closest ? ev.target.closest("[data-sp-packet]") : null;
    if (!btn) return;
    var sp = dataState.shortPays.filter(function (s) { return String(s.id) === btn.getAttribute("data-sp-packet"); })[0];
    if (!sp) return;
    showPacket({
      claimId: sp.claim_id, payer: sp.payer, billed: Number(sp.billed) || 0,
      deductible: Math.max((Number(sp.billed) || 0) - (Number(sp.due) || 0), 0),
      due: Number(sp.due) || 0, paid: Number(sp.paid) || 0,
      owed: Number(sp.owed) || 0, reason: sp.reason || "Short-paid"
    }, "app", true);
  });

  /* Dashboard run + save */
  var dashUnsaved = false;
  $("#dashRunBtn").addEventListener("click", function () {
    var up = uploads.dash;
    if (!up.billed || !up.paid) return;
    try {
      contexts.dash.result = runCheckEngine(up.billed.rows, up.paid.rows);
      contexts.dash.selected = contexts.dash.result.totals.flagged ? 0 : -1;
      contexts.dash.showAll = false;
      renderResults("dash");
      dashUnsaved = true;
      $("#dashSaveBtn").disabled = false;
      $("#dashRunStatus").textContent = "Check done: " + money(contexts.dash.result.totals.owed) +
        " owed across " + contexts.dash.result.totals.flagged + " flagged claim(s). Save it to track the appeals.";
      $("#dashRunStatus").classList.remove("error");
    } catch (err) {
      renderError(contexts.dash.container, err.message);
    }
  });
  $("#dashSaveBtn").addEventListener("click", function () {
    if (!contexts.dash.result || !dashUnsaved) return;
    var btn = $("#dashSaveBtn");
    btn.disabled = true;
    saveCheck(contexts.dash.result, $("#periodLabel").value.trim()).then(function () {
      dashUnsaved = false;
      $("#dashRunStatus").textContent = dataState.mode === "local"
        ? "Saved on this computer. Flagged claims are in your list below."
        : "Saved to your account. Flagged claims are in your list below.";
    }).catch(function (err) {
      btn.disabled = false;
      $("#dashRunStatus").textContent = "Could not save: " + (err.message || err);
      $("#dashRunStatus").classList.add("error");
    });
  });

  /* Settings */
  $("#saveShopBtn").addEventListener("click", function () {
    var name = $("#shopName").value.trim();
    saveShopName(name).then(function () {
      $("#shopStatus").textContent = "Shop name saved.";
      $("#shopStatus").classList.remove("error");
    }).catch(function (err) {
      $("#shopStatus").textContent = "Could not save: " + (err.message || err);
      $("#shopStatus").classList.add("error");
    });
  });
  $("#deleteDataBtn").addEventListener("click", function () {
    var ok = window.confirm("Delete all your saved checks and short-pays? This cannot be undone.");
    if (!ok) return;
    deleteAllData().then(function () {
      $("#deleteStatus").textContent = "Done. Your saved data is deleted.";
      $("#deleteStatus").classList.remove("error");
    }).catch(function (err) {
      $("#deleteStatus").textContent = "Could not delete: " + (err.message || err);
      $("#deleteStatus").classList.add("error");
    });
  });

  /* ---------------- Auth + app entry ---------------- */
  var appEntered = false;
  function setModePill() {
    $("#modePill").textContent =
      dataState.mode === "local" ? "Local mode · this computer" :
      dataState.mode === "supabase" ? "Account saving on" : "Sign-in unavailable";
  }
  function showDashboard() {
    $("#signinCard").hidden = true;
    $("#dashboard").hidden = false;
    $("#signOutBtn").hidden = dataState.mode !== "supabase";
    if (!dataState.loaded) loadDashboardData(); else renderDashboard();
  }
  function showSignin() {
    $("#signinCard").hidden = false;
    $("#dashboard").hidden = true;
    $("#signOutBtn").hidden = true;
  }

  function onEnterApp() {
    setModePill();
    if (dataState.mode === "local") {
      if (!appEntered) {
        appEntered = true;
        $("#signinHeading").textContent = "Your ledger, on this computer";
        $("#signinCopy").innerHTML =
          "Account saving is being switched on. Until then, your dashboard saves checks and appeals " +
          "in this browser, on this computer — the product works in full, nothing is uploaded, and " +
          "nothing is sent to a server. When accounts open, signing in will move saving to your account.";
        $("#signinForm").hidden = true;
        var open = document.createElement("button");
        open.type = "button";
        open.className = "btn btn-primary btn-lg";
        open.textContent = "Open my dashboard";
        open.style.marginTop = "20px";
        open.addEventListener("click", showDashboard);
        $("#signinCard").insertBefore(open, $("#signinCard .signin-fine"));
      }
      if ($("#dashboard").hidden && !dataState.loaded) showSignin();
      return;
    }
    if (dataState.mode === "unavailable") {
      $("#signinHeading").textContent = "Sign-in is not available right now";
      $("#signinCopy").textContent =
        "The sign-in service could not load. The free checker on the home page still works in full — your files never leave your computer either way.";
      $("#signinForm").hidden = true;
      showSignin();
      return;
    }
    // Supabase mode
    if (dataState.user) showDashboard(); else showSignin();
  }

  $("#signinForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var email = $("#signinEmail").value.trim();
    var status = $("#signinStatus");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      status.textContent = "That email does not look right. Check it and try again.";
      status.classList.add("error");
      return;
    }
    if (!supabaseClient) {
      status.textContent = "Sign-in is not available right now.";
      status.classList.add("error");
      return;
    }
    var btn = $("#signinBtn");
    btn.disabled = true;
    status.classList.remove("error");
    status.textContent = "Sending your sign-in link…";
    supabaseClient.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname }
    }).then(function (res) {
      btn.disabled = false;
      if (res.error) {
        status.textContent = "Could not send the link: " + res.error.message;
        status.classList.add("error");
      } else {
        status.textContent = "Link sent to " + email + ". Open it on this computer and you will land back here, signed in.";
      }
    }).catch(function (err) {
      btn.disabled = false;
      status.textContent = "Could not send the link: " + (err.message || err);
      status.classList.add("error");
    });
  });

  $("#signOutBtn").addEventListener("click", function () {
    if (!supabaseClient) return;
    supabaseClient.auth.signOut().then(function () {
      dataState.user = null; dataState.loaded = false;
      dataState.checks = []; dataState.shortPays = []; dataState.shopId = null;
      showSignin();
    });
  });

  function initAuth() {
    if (dataState.mode !== "supabase") return;
    supabaseClient = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
    supabaseClient.auth.getSession().then(function (res) {
      var session = res.data && res.data.session;
      dataState.user = session ? session.user : null;
      if (currentView === "app") onEnterApp();
    });
    supabaseClient.auth.onAuthStateChange(function (event, session) {
      dataState.user = session ? session.user : null;
      if (event === "SIGNED_IN" && dataState.user) {
        dataState.loaded = false;
        if (window.location.hash !== "#/app") window.location.hash = "#/app";
        else onEnterApp();
      } else if (event === "SIGNED_OUT" && currentView === "app") {
        showSignin();
      }
    });
  }

  /* ---------------- Init ---------------- */
  initAuth();
  route();
  observeReveals();
})();
