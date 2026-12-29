/* ==========================================================================
   CHEEKO BANK — script-admin.js (v3 · Portal Pegawai #admin)
   PT Bank Cheeko Digital Indonesia · Prototipe akademik Polsri

   Dimuat setelah script.js (keduanya `defer`). Seluruh logika perbankan
   dipakai ulang dari window.CheekoApp.engine, tanpa duplikasi.
   Hook yang didaftarkan: adminEnter dan adminRender (dipanggil setiap commit).

   Daftar isi:
     00 Koneksi ke CheekoApp & helper
     01 Login petugas, pemilih peran, RBAC tab
     02 Manajemen Nasabah (Customer Service)
     03 Pengaduan (Customer Service)
     04 Loket Setor Tunai (Teller)
     05 Monitor Agen (Digital Banking Officer)
     06 Kontrol Waktu / TimeMachine (Digital Banking Officer)
     07 Workbench Kredit 6C (Analis Kredit 1 dan 2)
     08 Audit Log (semua peran)
     09 Cadangan, Restore, Integritas, Reset Pabrik (Digital Banking Officer)
   ========================================================================== */
"use strict";

(function () {

  /* ======================================================================
     00. KONEKSI KE CheekoApp & HELPER
     ====================================================================== */
  if (!window.CheekoApp) {
    console.error("script-admin.js memerlukan script.js (window.CheekoApp). Pastikan script.js dimuat lebih dulu.");
    return;
  }
  const App = window.CheekoApp;
  const E = App.engine;
  const H = App.helpers;
  const $ = H.$;
  const $$ = H.$$;
  const on = H.on;
  const UI = H.UI;
  const Guard = H.Guard;
  const Q = E.Q;
  const Credit = E.Credit;
  const Customers = E.Customers;
  const Teller = E.Teller;
  const TimeMachine = E.TimeMachine;
  const Session = E.Session;
  const Agents = E.Agents;
  const Security = E.Security;
  const RuleError = E.RuleError;
  const esc = App.escapeHTML;
  const rp = App.formatIDR;
  const fmtDate = App.formatDate;
  const S = function () { return App.state; };

  const ROLES = ["Customer Service", "Teller", "Digital Banking Officer", "Analis Kredit 1", "Analis Kredit 2"];
  const TABS = {
    "Customer Service": ["customers", "complaints", "audit"],
    "Teller": ["teller", "audit"],
    "Digital Banking Officer": ["agents", "timemachine", "backup", "audit"],
    "Analis Kredit 1": ["credit", "audit"],
    "Analis Kredit 2": ["credit", "audit"]
  };

  /** Jalankan aksi tunggal dengan kunci anti klik ganda dan penanganan RuleError. */
  function run(fn) {
    if (Admin.busy) return;
    Admin.busy = true;
    try { fn(); }
    catch (e) {
      if (e && e.isRuleError) UI.toast(e.message, "error");
      else { console.error(e); UI.toast("Terjadi kesalahan tak terduga.", "error"); }
    } finally { setTimeout(function () { Admin.busy = false; }, 400); }
  }

  function chip(cls, text) { return '<span class="status-chip ' + cls + '">' + esc(text) + "</span>"; }
  function roleChip(role) { return '<span class="role-chip" data-role="' + esc(role) + '">' + esc(role) + "</span>"; }
  function appChip(l) {
    if (l.status === "Dicairkan") return l.loanStatus === "Lunas" ? chip("is-selesai", "Lunas") : chip("is-dicairkan", "Berjalan");
    const map = { "Diajukan": "is-menunggu", "Perlu Informasi Tambahan": "is-info", "Menunggu Reviu Analis 2": "is-info", "Disetujui": "is-disetujui", "Ditolak": "is-ditolak" };
    return chip(map[l.status] || "is-neutral", l.status);
  }
  function actionBtn(label, action, id, cls) {
    return '<button type="button" class="action-pill' + (cls ? " " + cls : "") + '" data-' + action.attr + '="' + esc(action.name) + '" data-' + action.idAttr + '="' + esc(id) + '">' + esc(label) + "</button>";
  }
  function setText(sel, text) { const el = $(sel); if (el) el.textContent = text; }


  const Admin = {
    busy: false,
    custFilter: "all",
    selectedApp: null,
    drafts: {},
    reasonCb: null,
    pendingImport: null,

    role: function () { const s = Session.data.staff; return s ? s.role : null; },
    require: function (list) {
      if (list.indexOf(Admin.role()) === -1) throw RuleError("Peran " + (Admin.role() || "-") + " tidak berwenang melakukan aksi ini.");
    },

    /* ====================================================================
       01. LOGIN PETUGAS, PEMILIH PERAN, RBAC TAB
       ==================================================================== */
    init: function () {
      App.registerHook("adminEnter", Admin.render);
      App.registerHook("adminRender", Admin.render);

      /* Login */
      const login = $("#adminLogin");
      on(login, "submit", function (e) {
        e.preventDefault();
        Guard.run(login, $("#adminLoginError"), function () {
          Security.verifyPasscode($("#adminPass").value);
          const role = $("#loginRole").value;
          if (ROLES.indexOf(role) === -1) throw RuleError("Pilih peran awal petugas.");
          Session.startStaff(role);
          $("#adminPass").value = "";
          App.commit();
          UI.toast("Masuk sebagai " + role + ".", "success");
          return "staff@" + Date.now();
        });
      });
      on($("#adminLogoutBtn"), "click", function () {
        Session.end("staff", "manual");
        UI.toast("Anda sudah keluar dari Portal Pegawai. Data tetap tersimpan.", "success");
      });
      on($("#roleSelect"), "change", function (e) {
        run(function () {
          const next = e.target.value;
          const prev = Admin.role();
          if (ROLES.indexOf(next) === -1 || !Session.data.staff) return;
          Session.data.staff.role = next;
          Session.save();
          App.addAudit(next, "Ganti Peran", next, "Dari " + prev);
          Admin.selectedApp = null;
          App.commit();
          UI.toast("Peran aktif: " + next + ".", "success");
        });
      });
      on($("#adminTabs"), "cheeko:tab", function () { Admin.renderActive(); });

      /* Modal alasan (dipakai Tolak, Blokir, Buka Blokir, jawaban pengaduan) */
      on($("#reasonConfirm"), "click", Admin.confirmReason);

      Admin.initCustomers();
      Admin.initComplaints();
      Admin.initTeller();
      Admin.initTimeMachine();
      Admin.initWorkbench();
      Admin.initAudit();
      Admin.initBackup();
      Admin.render();
    },

    render: function () {
      const login = $("#adminLogin");
      const shell = $("#adminApp");
      if (!login || !shell) return;
      const staff = Session.data.staff;
      if (!staff) {
        login.hidden = false;
        shell.hidden = true;
        return;
      }
      login.hidden = true;
      shell.hidden = false;
      const role = staff.role;
      const sel = $("#roleSelect");
      if (sel && sel.value !== role) sel.value = role;
      const badge = $("#roleBadge");
      if (badge) { badge.textContent = role; badge.dataset.role = role; }
      setText("#adminSimDate", fmtDate(S().simDate, false));
      Admin.applyRole(role);
      Admin.renderActive();
    },

    /** RBAC: tab dan panel yang tidak berhak disembunyikan (tidak dirender), bukan hanya dinonaktifkan. */
    applyRole: function (role) {
      const allowed = TABS[role] || [];
      $$("[data-atab]", $("#adminTabs")).forEach(function (btn) {
        const ok = allowed.indexOf(btn.dataset.atab) !== -1;
        btn.hidden = !ok;
        const panel = document.getElementById(btn.getAttribute("aria-controls"));
        if (panel && !ok) { panel.hidden = true; panel.classList.remove("is-active"); }
      });
      const list = $("#adminTabs");
      const act = list ? $("[data-atab].is-active", list) : null;
      if (list && (!act || act.hidden || allowed.indexOf(act.dataset.atab) === -1)) H.selectTabByName(list, allowed[0]);
    },
    activeTab: function () {
      const a = $("#adminTabs [data-atab].is-active");
      return a && !a.hidden ? a.dataset.atab : null;
    },
    renderActive: function () {
      const t = Admin.activeTab();
      if (t === "customers") Admin.renderCustomers();
      else if (t === "complaints") Admin.renderComplaints();
      else if (t === "teller") Admin.renderTeller();
      else if (t === "agents") Admin.renderAgents();
      else if (t === "timemachine") Admin.renderTimeMachine();
      else if (t === "credit") Admin.renderCredit();
      else if (t === "audit") Admin.renderAudit();
      else if (t === "backup") Admin.renderBackup();
    },

    /* --- Modal alasan --- */
    askReason: function (o) {
      Admin.reasonCb = o;
      setText("#reasonTitle", o.title);
      setText("#reasonLabel", o.label);
      setText("#reasonConfirm", o.confirm || "Konfirmasi");
      const inp = $("#reasonInput");
      if (inp) inp.value = "";
      setText("#reasonError", "");
      UI.openModal("reasonModal");
    },
    confirmReason: function () {
      const o = Admin.reasonCb;
      if (!o) return;
      const inp = $("#reasonInput");
      const v = inp ? inp.value.trim() : "";
      const min = o.minLen || 10;
      if (v.length < min) { setText("#reasonError", "Tulis alasan minimal " + min + " karakter agar tercatat jelas di audit."); if (inp) inp.focus(); return; }
      try {
        o.onConfirm(v);
        Admin.reasonCb = null;
        UI.closeModal("reasonModal");
      } catch (e) {
        if (e && e.isRuleError) setText("#reasonError", e.message); else { console.error(e); setText("#reasonError", "Terjadi kesalahan tak terduga."); }
      }
    },

    /* ====================================================================
       02. MANAJEMEN NASABAH (CUSTOMER SERVICE)
       ==================================================================== */
    initCustomers: function () {
      on($("#custSearch"), "input", Admin.renderCustomers);
      $$("[data-cfilter]").forEach(function (b) {
        on(b, "click", function () {
          Admin.custFilter = b.dataset.cfilter;
          $$("[data-cfilter]").forEach(function (x) { const isOn = x === b; x.classList.toggle("is-active", isOn); x.setAttribute("aria-pressed", String(isOn)); });
          Admin.renderCustomers();
        });
      });
      const handler = function (e) {
        const b = e.target.closest ? e.target.closest("[data-cust-action]") : null;
        if (b) Admin.custAction(b.dataset.custAction, b.dataset.cid);
      };
      on($("#custTable"), "click", handler);
      on($("#custDetailModal"), "click", handler);
    },
    custActions: function (c) {
      const A = function (label, name, cls) { return actionBtn(label, { attr: "cust-action", name: name, idAttr: "cid" }, c.id, cls); };
      const out = [A("Detail", "detail")];
      if (c.status === "Menunggu") { out.push(A("Setujui & Aktifkan", "approve", "is-primary")); out.push(A("Tolak", "reject", "is-danger")); }
      if (c.status === "Aktif") out.push(A("Blokir", "block", "is-danger"));
      if (c.status === "Diblokir") out.push(A("Buka Blokir", "unblock", "is-primary"));
      return out.join("");
    },
    renderCustomers: function () {
      const body = $("#custTable");
      if (!body) return;
      const q = ($("#custSearch") ? $("#custSearch").value : "").trim().toLowerCase();
      const f = Admin.custFilter;
      const order = { "Menunggu": 0, "Aktif": 1, "Diblokir": 2, "Ditolak": 3 };
      const rows = S().customers.filter(function (c) {
        if (f !== "all" && c.status !== f) return false;
        if (!q) return true;
        const nums = Q.accountsOf(c.id).map(function (a) { return a.number; }).join(" ");
        return (c.name + " " + c.nik + " " + c.phone + " " + nums).toLowerCase().indexOf(q) !== -1;
      }).sort(function (a, b) { return (order[a.status] - order[b.status]) || (a.registeredAt < b.registeredAt ? 1 : -1); });
      body.innerHTML = rows.length ? rows.map(function (c) {
        const accs = Q.accountsOf(c.id).map(function (a) { return esc(Q.prodName(a).replace("Cheeko ", "") + " " + a.number); }).join("<br>");
        return '<tr><th scope="row">' + esc(c.name) + '</th><td class="num">' + esc(App.maskNik(c.nik)) + '</td><td class="num">' + esc(c.phone) + '</td><td class="num">' + accs +
          "</td><td>" + chip(UI.statusClass(c.status), c.status) + '</td><td class="num">' + esc(fmtDate(c.registeredAt, false)) + '</td><td><div class="row-actions">' + Admin.custActions(c) + "</div></td></tr>";
      }).join("") : '<tr><td colspan="7"><p class="empty-state">Tidak ada nasabah pada filter ini.</p></td></tr>';
    },
    custAction: function (action, cid) {
      run(function () {
        const c = Q.customer(cid);
        if (!c) throw RuleError("Nasabah tidak ditemukan.");
        const role = Admin.role();
        if (action === "detail") { Admin.openCustDetail(c); return; }
        Admin.require(["Customer Service"]);
        UI.closeModal("custDetailModal");
        if (action === "approve") {
          Customers.activate(cid, role);
          App.commit();
          UI.toast(c.name + " diaktifkan.", "success");
        } else if (action === "reject") {
          Admin.askReason({ title: "Tolak pendaftaran", label: "Alasan penolakan untuk " + c.name + " (minimal 10 karakter)", confirm: "Tolak Pendaftaran", onConfirm: function (r) { Customers.reject(cid, r, role); App.commit(); UI.toast("Pendaftaran " + c.name + " ditolak.", "success"); } });
        } else if (action === "block") {
          Admin.askReason({ title: "Blokir nasabah", label: "Alasan pemblokiran " + c.name + " (minimal 10 karakter)", confirm: "Blokir Nasabah", onConfirm: function (r) { Customers.block(cid, r, role); App.commit(); UI.toast(c.name + " diblokir.", "success"); } });
        } else if (action === "unblock") {
          Admin.askReason({ title: "Buka blokir", label: "Alasan membuka blokir " + c.name + " (minimal 10 karakter)", confirm: "Buka Blokir", onConfirm: function (r) { Customers.unblock(cid, r, role); App.commit(); UI.toast("Blokir " + c.name + " dibuka.", "success"); } });
        }
      });
    },
    openCustDetail: function (c) {
      const accs = Q.accountsOf(c.id).map(function (a) {
        const extra = a.product === "vault" ? " · " + a.meta.placement : "";
        return esc(Q.prodName(a) + " " + a.number + " · " + rp(a.balance) + extra);
      }).join("<br>");
      const dec = c.decision ? esc(c.decision.by + " (" + fmtDate(c.decision.at, false) + "): " + c.decision.reason) : "Belum ada keputusan";
      const row = function (k, v) { return "<div><dt>" + esc(k) + "</dt><dd>" + v + "</dd></div>"; };
      setText("#custDetailTitle", c.name);
      const body = $("#custDetailBody");
      if (body) body.innerHTML = '<dl class="profile-grid">' +
        row("Status akun", chip(UI.statusClass(c.status), c.status)) + row("NIK", '<span class="num">' + esc(c.nik) + "</span>") + row("Nomor HP", '<span class="num">' + esc(c.phone) + "</span>") +
        row("Email", esc(c.email || "-")) + row("Pekerjaan", esc(c.job || "-")) + row("Alamat", esc(c.address || "-")) +
        row("Tujuan pembukaan rekening", esc(c.purpose || "-")) + row("Sumber dana", esc(c.incomeSource || "-")) +
        row("e-KYC", esc(c.ekyc ? "Terverifikasi " + fmtDate(c.ekyc.verifiedAt, false) + " (" + c.ekyc.method + ")" : "Belum")) +
        row("Terdaftar", esc(fmtDate(c.registeredAt, false))) + row("Rekening", accs) + row("Keputusan terakhir", dec) + "</dl>";
      const actions = $("#custDetailActions");
      if (actions) actions.innerHTML = '<button class="btn btn-ghost" type="button" data-close>Tutup</button>' + Admin.custActions(c).replace(/<button type="button" class="action-pill" data-cust-action="detail"[^>]*>Detail<\/button>/, "");
      UI.openModal("custDetailModal");
    },

    /* ====================================================================
       03. PENGADUAN (CUSTOMER SERVICE)
       ==================================================================== */
    initComplaints: function () {
      on($("#cmpTable"), "click", function (e) {
        const b = e.target.closest ? e.target.closest("[data-cmp-action]") : null;
        if (!b) return;
        const id = b.dataset.pid;
        const action = b.dataset.cmpAction;
        run(function () {
          Admin.require(["Customer Service"]);
          const c = S().complaints.find(function (x) { return x.id === id; });
          if (!c) throw RuleError("Tiket pengaduan tidak ditemukan.");
          const role = Admin.role();
          if (action === "process") {
            if (c.status !== "Baru") throw RuleError("Tiket ini sudah diproses.");
            c.status = "Diproses";
            c.handledBy = role;
            App.addAudit(role, "Pengaduan Diproses", id, c.category + " · " + c.name);
            if (c.customerId) App.addNotification(c.customerId, "Pengaduan " + id + " diproses", "Customer Service sedang menangani pengaduan Anda.");
            App.commit();
            UI.toast("Tiket " + id + " diproses.", "success");
          } else if (action === "resolve") {
            Admin.askReason({
              title: "Selesaikan pengaduan " + id, label: "Jawaban untuk nasabah (minimal 10 karakter)", confirm: "Kirim Jawaban & Selesaikan",
              onConfirm: function (reply) {
                c.status = "Selesai"; c.reply = reply; c.handledBy = role;
                App.addAudit(role, "Pengaduan Selesai", id, reply);
                if (c.customerId) App.addNotification(c.customerId, "Pengaduan " + id + " selesai", reply);
                App.commit();
                UI.toast("Tiket " + id + " selesai.", "success");
              }
            });
          }
        });
      });
    },
    renderComplaints: function () {
      const body = $("#cmpTable");
      if (!body) return;
      const map = { "Baru": "is-menunggu", "Diproses": "is-info", "Selesai": "is-selesai" };
      const list = S().complaints;
      body.innerHTML = list.length ? list.map(function (c) {
        let act = "";
        if (c.status === "Baru") act = actionBtn("Proses", { attr: "cmp-action", name: "process", idAttr: "pid" }, c.id, "is-primary");
        if (c.status === "Diproses") act = actionBtn("Selesaikan", { attr: "cmp-action", name: "resolve", idAttr: "pid" }, c.id, "is-primary");
        const msg = c.message.length > 120 ? c.message.slice(0, 117) + "..." : c.message;
        return '<tr><th scope="row" class="num">' + esc(c.id) + '</th><td class="num">' + esc(fmtDate(c.simDate, false)) + "</td><td>" + esc(c.name) + "</td><td>" + esc(c.category) + "</td><td>" + esc(msg) +
          (c.reply ? "<br><small>Jawaban: " + esc(c.reply) + "</small>" : "") + "</td><td>" + chip(map[c.status] || "is-neutral", c.status) + '</td><td><div class="row-actions">' + act + "</div></td></tr>";
      }).join("") : '<tr><td colspan="7"><p class="empty-state">Belum ada pengaduan. Pengaduan dari halaman Hukum & Legalitas akan muncul di sini.</p></td></tr>';
    },

    /* ====================================================================
       04. LOKET SETOR TUNAI (TELLER)
       ==================================================================== */
    initTeller: function () {
      const form = $("#tellerForm");
      if (!form) return;
      UI.moneyInput($("#tlAmount"));
      UI.digitsInput($("#tlAccount"), 11);
      on($("#tlAccount"), "input", Admin.lookupAccount);
      on($("#tlDepositor"), "change", Admin.syncDepositor);
      on(form, "input", function () { setText("#tlError", ""); UI.clearInvalid(form); });
      on(form, "submit", function (e) {
        e.preventDefault();
        Guard.run(form, $("#tlError"), function () {
          Admin.require(["Teller"]);
          const r = Teller.deposit({
            account: $("#tlAccount").value, amount: App.parseNum($("#tlAmount").value), incomeSource: $("#tlIncomeSource").value,
            depositor: $("#tlDepositor").value, depositorName: $("#tlDepositorName").value
          }, Admin.role());
          App.commit();
          UI.showReceipt(r);
          $("#tlAmount").value = "";
          $("#tlAccount").value = "";
          $("#tlDepositorName").value = "";
          Admin.lookupAccount();
          return r.tx.ref;
        });
      });
      Admin.syncDepositor();
    },
    syncDepositor: function () {
      const other = $("#tlDepositor") && $("#tlDepositor").value === "other";
      const f = $("#tlDepositorNameField");
      if (f) f.hidden = !other;
    },
    lookupAccount: function () {
      const box = $("#tlLookup");
      if (!box) return;
      const n = ($("#tlAccount").value || "").replace(/\D/g, "");
      box.classList.remove("is-ok", "is-error");
      if (n.length < 11) { box.textContent = "Masukkan nomor rekening untuk melihat pemilik dan status."; return; }
      const acc = Q.accountByNumber(n);
      if (!acc) { box.textContent = "Nomor rekening tidak ditemukan."; box.classList.add("is-error"); return; }
      const c = Q.customer(acc.customerId);
      const extra = acc.product === "vault" ? " · Vault: " + acc.meta.placement + ", sumber dana " + (acc.meta.fundSource === "teller" ? "setor tunai Teller" : "debit Daily") : "";
      if (c.status !== "Aktif") {
        box.textContent = c.name + " · " + Q.prodName(acc) + " · status " + c.status + ". Setor tunai hanya untuk nasabah Aktif.";
        box.classList.add("is-error");
      } else {
        box.textContent = c.name + " · " + Q.prodName(acc) + " · status Aktif · saldo " + rp(acc.balance) + extra;
        box.classList.add("is-ok");
      }
    },
    renderTeller: function () {
      const list = $("#tlRecent");
      if (!list) return;
      const items = S().transactions.filter(function (t) { return t.actor === "Teller" && (t.kind === "setor-tunai" || t.kind === "vault-penempatan") && !t.hidden; })
        .sort(function (a, b) { return b.seq - a.seq; }).slice(0, 8);
      list.innerHTML = items.length ? items.map(function (t) {
        const acc = Q.account(t.accountId);
        const c = acc ? Q.customer(acc.customerId) : null;
        return '<li class="item-card"><h3>' + esc(rp(t.amount)) + " · " + esc(c ? c.name : "-") + "</h3><p>" + esc(acc ? Q.prodName(acc) + " " + acc.number : "-") + " · " + esc(t.detail) + "</p><p>" + esc(fmtDate(t.ts)) + " · ref " + esc(t.ref) + "</p></li>";
      }).join("") : '<li class="item-card"><p>Belum ada setoran pada sesi ini.</p></li>';
    },

    /* ====================================================================
       05. MONITOR AGEN (DIGITAL BANKING OFFICER)
       ==================================================================== */
    renderAgents: function () {
      const body = $("#agentTable");
      if (body) {
        body.innerHTML = S().agents.map(function (a) {
          const st = Agents.status(a);
          return '<tr><th scope="row" class="num">' + esc(a.id) + "</th><td>" + esc(a.name) + "</td><td>" + esc(Agents.channelLabel(a)) + '</td><td class="num">' + esc(rp(a.kas)) + '</td><td class="num">' + esc(rp(a.float)) + "</td><td>" + chip("is-" + st.key, st.label) + "</td></tr>";
        }).join("");
      }
      const tb = $("#agentTokenTable");
      if (tb) {
        const map = { "Aktif": "is-info", "Selesai": "is-selesai", "Kedaluwarsa": "is-neutral", "Dibatalkan": "is-neutral" };
        const list = S().tokens.slice().reverse().slice(0, 15);
        tb.innerHTML = list.length ? list.map(function (t) {
          const c = Q.customer(t.customerId);
          const a = Q.agent(t.agentId);
          return "<tr><td>" + (t.kind === "withdraw" ? "Tarik" : "Setor") + "</td><td>" + esc(c ? c.name : "-") + "</td><td>" + esc(a ? a.name : "-") + '</td><td class="num">' + esc(rp(t.amount)) + '</td><td class="num">' + esc(t.code) + "</td><td>" + chip(map[t.status] || "is-neutral", t.status) + "</td></tr>";
        }).join("") : '<tr><td colspan="6"><p class="empty-state">Belum ada token. Token terbit saat nasabah memakai Teman Cheeko.</p></td></tr>';
      }
    },

    /* ====================================================================
       06. KONTROL WAKTU / TIMEMACHINE (DIGITAL BANKING OFFICER)
       ==================================================================== */
    initTimeMachine: function () {
      [["#tmDay", "day"], ["#tmMonth", "month"], ["#tmYear", "year"]].forEach(function (p) {
        on($(p[0]), "click", function () { Admin.advance(p[1]); });
      });
    },
    advance: function (unit) {
      run(function () {
        Admin.require(["Digital Banking Officer"]);
        const busy = $("#tmBusy");
        const buttons = ["#tmDay", "#tmMonth", "#tmYear"].map(function (s) { return $(s); });
        const approx = unit === "day" ? 1 : unit === "month" ? 31 : 365;
        if (busy) { busy.hidden = false; busy.textContent = "Memproses sampai " + approx + " hari..."; }
        buttons.forEach(function (b) { if (b) { b.disabled = true; b.classList.add("is-busy"); } });
        Admin.busy = true;
        setTimeout(function () {
          try {
            const r = TimeMachine.advance(unit, Admin.role());
            const st = S();
            st.tmHistory = (st.tmHistory || []);
            st.tmHistory.unshift(r);
            st.tmHistory = st.tmHistory.slice(0, 20);
            App.commit();
            UI.toast("Waktu simulasi maju ke " + fmtDate(st.simDate, false) + ".", "success");
          } catch (e) {
            if (e && e.isRuleError) UI.toast(e.message, "error"); else { console.error(e); UI.toast("Proses waktu gagal.", "error"); }
          } finally {
            buttons.forEach(function (b) { if (b) { b.disabled = false; b.classList.remove("is-busy"); } });
            if (busy) busy.hidden = true;
            setTimeout(function () { Admin.busy = false; }, 200);
          }
        }, 40);
      });
    },
    renderTimeMachine: function () {
      const st = S();
      setText("#simDayName", App.dayName(st.simDate));
      setText("#simDateDisplay", App.longDate(st.simDate));
      const box = $("#tmResult");
      const r = st.lastTm;
      if (box) {
        const tile = function (k, v) { return "<div><dt>" + esc(k) + '</dt><dd class="num">' + esc(v) + "</dd></div>"; };
        box.innerHTML = r ? "<h3>Hasil proses terakhir</h3><dl>" +
          tile("Periode", fmtDate(r.from, false) + " → " + fmtDate(r.to, false)) + tile("Hari diproses", String(r.days)) + tile("Tutup buku", String(r.months)) +
          tile("Bunga bruto", rp(r.interestGross)) + tile("PPh Final 20%", rp(r.tax)) + tile("Bunga neto", rp(r.interestNet)) + tile("Biaya admin BizGiro", rp(r.bizFee)) +
          tile("Vault jatuh tempo", r.vaultMatured + " (ARO " + r.vaultAro + ")") + tile("Cicilan jatuh tempo", String(r.installmentsDue)) + tile("Denda terakumulasi", rp(r.lateFeeAccrued)) + tile("Token kedaluwarsa", String(r.tokensExpired)) +
          "</dl>" + (r.lines && r.lines.length ? "<ul>" + r.lines.slice(0, 12).map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") + "</ul>" : "")
          : '<p class="hint">Belum ada proses waktu. Tekan salah satu tombol di atas.</p>';
      }
      const hist = $("#tmHistory");
      if (hist) {
        const list = (st.tmHistory || []).slice(1, 9);
        hist.innerHTML = list.length ? list.map(function (h) {
          return '<li class="item-card"><h3>' + esc(fmtDate(h.from, false) + " → " + fmtDate(h.to, false)) + "</h3><p>" + h.days + " hari · bunga bruto " + esc(rp(h.interestGross)) + " · pajak " + esc(rp(h.tax)) + " · admin " + esc(rp(h.bizFee)) + "</p></li>";
        }).join("") : '<li class="item-card"><p>Belum ada riwayat sebelumnya.</p></li>';
      }
    },

    /* ====================================================================
       07. WORKBENCH KREDIT 6C (ANALIS KREDIT 1 DAN 2)
       ==================================================================== */
    initWorkbench: function () {
      on($("#wbFilter"), "change", Admin.renderCredit);
      on($("#wbList"), "click", function (e) {
        const b = e.target.closest ? e.target.closest("[data-app-id]") : null;
        if (!b) return;
        Admin.selectedApp = b.dataset.appId;
        Admin.renderCredit();
      });
      const body = $("#wbBody");
      on(body, "change", function (e) {
        const app = Admin.currentApp();
        if (!app) return;
        const d = Admin.draftOf(app);
        const t = e.target;
        if (t.matches && t.matches("[data-doc]")) { d.docs[t.dataset.doc] = t.checked; Admin.updateRec(app); }
        if (t.matches && t.matches('[name="wbRec"]')) { d.rec = t.value; Admin.updateRec(app); }
      });
      on($("#wbNotes"), "input", function () {
        const app = Admin.currentApp();
        if (!app) return;
        Admin.draftOf(app).notes = $("#wbNotes").value;
        Admin.updateRec(app);
      });
      on($("#wbSaveBtn"), "click", function () {
        run(function () {
          Admin.require(["Analis Kredit 1"]);
          const app = Admin.currentApp();
          if (!app) throw RuleError("Pilih pengajuan terlebih dahulu.");
          const d = Admin.draftOf(app);
          if (!d.rec) throw RuleError("Pilih salah satu rekomendasi awal.");
          Credit.recommend(app.id, { docs: d.docs, notes: d.notes, recommendation: d.rec }, Admin.role());
          delete Admin.drafts[app.id];
          App.commit();
          UI.toast("Rekomendasi awal " + app.id + " tersimpan: " + app.analysis.recommendation + ".", "success");
        });
      });
      const review = function (decision) {
        return function () {
          run(function () {
            Admin.require(["Analis Kredit 2"]);
            const app = Admin.currentApp();
            if (!app) throw RuleError("Pilih pengajuan terlebih dahulu.");
            Credit.review(app.id, decision, $("#wbReviewNotes").value, Admin.role());
            if ($("#wbReviewNotes")) $("#wbReviewNotes").value = "";
            App.commit();
            UI.toast("Reviu " + app.id + ": " + app.status + ".", "success");
          });
        };
      };
      on($("#wbApproveBtn"), "click", review("Setuju"));
      on($("#wbRejectBtn"), "click", review("Tolak"));
      on($("#wbReturnBtn"), "click", review("Kembalikan"));
      on($("#wbDisburseBtn"), "click", function () {
        run(function () {
          Admin.require(["Analis Kredit 2"]);
          const app = Admin.currentApp();
          if (!app) throw RuleError("Pilih pengajuan terlebih dahulu.");
          const r = Credit.disburse(app.id, Admin.role());
          App.commit();
          const cust = Q.customer(app.customerId);
          const acc = Q.account(app.accountId);
          UI.showReceipt({
            title: "Pencairan kredit berhasil", subtitle: "Dana dicairkan ke Cheeko Daily", amount: app.netDisbursed,
            rows: [["Waktu", fmtDate(r.tx.ts)], ["Tiket", app.id], ["Nasabah", cust ? cust.name : "-"], ["Produk", S().config.CREDIT[app.product].name],
              ["Rekening tujuan", acc ? Q.prodName(acc) + " · " + acc.number : "-"], ["Plafon", rp(app.principal)], ["Provisi", rp(app.provisi)], ["Dana cair bersih", rp(app.netDisbursed)],
              ["Tenor", app.tenor + " bulan"], ["Angsuran per bulan", rp(app.installment)], ["Jatuh tempo pertama", fmtDate(app.schedule[0].dueDate, false)], ["Dicairkan oleh", Admin.role()]],
            note: "Jadwal cicilan dan denda keterlambatan tampil di Cheeko Lantam nasabah."
          });
        });
      });
    },
    currentApp: function () { return S().loans.find(function (l) { return l.id === Admin.selectedApp; }) || null; },
    draftOf: function (app) {
      if (!Admin.drafts[app.id]) {
        Admin.drafts[app.id] = {
          docs: Object.assign({ ktp: false, income: false, nib: false, collateral: false }, app.analysis.docs),
          notes: app.analysis.notes || "", rec: app.analysis.recommendation || ""
        };
      }
      return Admin.drafts[app.id];
    },
    renderCredit: function () {
      const list = $("#wbList");
      if (!list) return;
      const f = $("#wbFilter") ? $("#wbFilter").value : "all";
      const apps = S().loans.filter(function (l) { return f === "all" || l.status === f; });
      list.innerHTML = apps.length ? apps.map(function (l) {
        const c = Q.customer(l.customerId);
        return '<button type="button" class="wb-case' + (l.id === Admin.selectedApp ? " is-selected" : "") + '" data-app-id="' + esc(l.id) + '"><strong>' + esc(l.id) + "</strong><small>" + esc((c ? c.name : "-") + " · " + S().config.CREDIT[l.product].name + " · " + rp(l.form.amount)) + "</small>" + appChip(l) + "</button>";
      }).join("") : '<p class="empty-state">Belum ada pengajuan pada filter ini.</p>';
      Admin.renderCreditDetail();
    },
    renderCreditDetail: function () {
      const empty = $("#wbEmpty");
      const body = $("#wbBody");
      if (!empty || !body) return;
      const app = Admin.currentApp();
      if (!app) { empty.hidden = false; body.hidden = true; return; }
      empty.hidden = true;
      body.hidden = false;
      const role = Admin.role();
      const f = app.form;
      const m = Credit.metrics(app);
      const editable = role === "Analis Kredit 1" && app.status === "Diajukan";
      const view = editable ? Admin.draftOf(app) : { docs: app.analysis.docs, notes: app.analysis.notes, rec: app.analysis.recommendation };
      const tile = function (k, v) { const el = $('[data-c="' + k + '"] [data-c-value]'); if (el) el.textContent = v; };
      const cust = Q.customer(app.customerId);
      tile("character", f.creditHistory + (cust ? " · nasabah " + cust.name : ""));
      tile("capacity", "Penghasilan " + rp(f.income) + " · pengeluaran " + rp(f.expense) + " · cicilan lain " + rp(f.otherInstallment));
      tile("capital", rp(f.capital));
      tile("collateral", f.collateralType + (f.collateralValue > 0 ? " · " + rp(f.collateralValue) : "") + (m.collateralRequired ? " · WAJIB" : ""));
      tile("condition", f.purpose + " · " + f.workType + " " + f.workName + " (" + f.workMonths + " bln). " + (f.purposeDetail || "") + (f.bizName ? " Usaha: " + f.bizName + "." : ""));
      tile("constraint", f.constraintText);

      setText("#wbIncomeNet", rp(m.netIncome));
      setText("#wbInstallment", rp(m.installment));
      setText("#wbProvisi", rp(m.provisi));
      setText("#wbNet", rp(m.net));
      setText("#wbCollRatio", m.collateralRatio === null ? "-" : Math.round(m.collateralRatio * 100) + "%" + (m.collateralRatio < 1 ? " (di bawah 100%)" : ""));
      const healthy = m.dsr <= S().config.DSR_MAX;
      setText("#wbDsr", m.dsr === Infinity ? "Tidak terhingga" : m.dsrPct.toFixed(2).replace(".", ",") + "%");
      const gauge = $("#wbDsrGauge");
      if (gauge) {
        const w = m.dsr === Infinity ? 100 : Math.min(100, m.dsrPct);
        gauge.classList.toggle("is-risk", !healthy);
        gauge.setAttribute("aria-valuenow", String(Math.round(w)));
        gauge.setAttribute("aria-valuetext", m.dsr === Infinity ? "DSR tidak terhingga" : "DSR " + m.dsrPct.toFixed(2) + " persen");
        const fill = $(".dsr-fill", gauge);
        if (fill) fill.style.width = w + "%";
      }
      const badge = $("#wbDsrBadge");
      if (badge) { badge.className = "status-chip " + (healthy ? "is-aktif" : "is-blokir"); badge.textContent = healthy ? "Sehat (≤ 35%)" : "Risiko tinggi (> 35%)"; }

      /* Dokumen */
      const relevant = { ktp: true, income: true, nib: app.product === "growumkm", collateral: m.collateralRequired || f.collateralType !== "Tidak Ada" };
      $$("[data-doc]", body).forEach(function (cb) {
        const k = cb.dataset.doc;
        cb.checked = !!view.docs[k];
        cb.disabled = !editable || !relevant[k];
      });
      const notes = $("#wbNotes");
      if (notes) { notes.value = view.notes || ""; notes.readOnly = !editable; }
      $$('[name="wbRec"]', body).forEach(function (r) { r.checked = view.rec === r.value; });
      const save = $("#wbSaveBtn");
      if (save) save.hidden = !editable;
      Admin.updateRec(app);

      /* Panel Analis 2 */
      const panel = $("#wbReviewPanel");
      const isA2 = role === "Analis Kredit 2";
      const show = isA2 && (app.status === "Menunggu Reviu Analis 2" || app.status === "Disetujui");
      if (panel) panel.hidden = !show;
      if (show) {
        const pending = app.status === "Menunggu Reviu Analis 2";
        const layak = app.analysis.recommendation === "Layak Dipertimbangkan";
        const acts = $(".card-actions", panel);
        if (acts) acts.hidden = !pending;
        const rn = $("#wbReviewNotes");
        if (rn) { rn.readOnly = !pending; if (!pending) rn.value = app.review.notes || ""; }
        const ap = $("#wbApproveBtn");
        if (ap) ap.disabled = !layak;
        const el = Credit.eligibility(cust);
        const dis = $("#wbDisburseBtn");
        const canDisburse = app.status === "Disetujui" && layak && el.ok;
        if (dis) dis.disabled = !canDisburse;
        let reason = "";
        if (pending && !layak) reason = "Rekomendasi Analis 1: " + app.analysis.recommendation + ". Pengajuan ini hanya bisa ditolak atau dikembalikan ke Analis 1.";
        else if (pending) reason = "Setujui pengajuan terlebih dahulu. Pencairan hanya aktif bila rekomendasi Layak Dipertimbangkan dan status Disetujui.";
        else if (!el.ok) reason = el.reason;
        else reason = "Siap dicairkan: " + rp(app.calc.netDisbursed) + " (plafon dikurangi provisi) ke Cheeko Daily nasabah.";
        setText("#wbDisburseReason", reason);
      }
    },
    /** Perbarui kunci pilihan "Layak Dipertimbangkan" dan alasannya (tanpa merender ulang seluruh panel). */
    updateRec: function (app) {
      const role = Admin.role();
      const editable = role === "Analis Kredit 1" && app.status === "Diajukan";
      const reasonEl = $("#wbRecReason");
      const radios = $$('[name="wbRec"]', $("#wbBody"));
      if (!editable) {
        radios.forEach(function (r) { r.disabled = true; });
        if (reasonEl) reasonEl.textContent = app.analysis.recommendation
          ? "Rekomendasi tersimpan: " + app.analysis.recommendation + " oleh " + app.analysis.by + " (" + fmtDate(app.analysis.at, false) + ")."
          : (app.status === "Diajukan" ? "Menunggu analisis Analis Kredit 1." : "");
        return;
      }
      const d = Admin.draftOf(app);
      const chk = Credit.canRecommendLayak(app, { docs: d.docs, notes: d.notes });
      radios.forEach(function (r) {
        r.disabled = r.value === "Layak Dipertimbangkan" ? !chk.ok : false;
        if (r.disabled && r.checked) { r.checked = false; d.rec = ""; }
      });
      if (reasonEl) reasonEl.textContent = chk.ok
        ? "Semua syarat Layak Dipertimbangkan terpenuhi."
        : "Pilihan Layak Dipertimbangkan terkunci. Selesaikan: " + chk.reasons.join("; ") + ".";
    },

    /* ====================================================================
       08. AUDIT LOG
       ==================================================================== */
    initAudit: function () {
      on($("#auditSearch"), "input", Admin.renderAudit);
      on($("#auditFilter"), "change", Admin.renderAudit);
    },
    renderAudit: function () {
      const body = $("#auditTable");
      if (!body) return;
      const q = ($("#auditSearch") ? $("#auditSearch").value : "").trim().toLowerCase();
      const f = $("#auditFilter") ? $("#auditFilter").value : "all";
      const all = S().auditLog.filter(function (a) {
        if (f !== "all" && a.actor !== f) return false;
        return !q || (a.action + " " + a.target + " " + a.detail + " " + a.actor).toLowerCase().indexOf(q) !== -1;
      }).slice().reverse();
      setText("#auditCount", String(all.length));
      body.innerHTML = all.slice(0, 400).map(function (a) {
        return '<tr><td class="num">' + esc(fmtDate(a.ts)) + "</td><td>" + roleChip(a.actor) + "</td><td>" + esc(a.action) + "</td><td>" + esc(a.target) + "</td><td>" + esc(a.detail) + "</td></tr>";
      }).join("") || '<tr><td colspan="5"><p class="empty-state">Tidak ada entri audit pada filter ini.</p></td></tr>';
    },

    /* ====================================================================
       09. CADANGAN, RESTORE, INTEGRITAS, RESET PABRIK
       ==================================================================== */
    initBackup: function () {
      on($("#exportJsonBtn"), "click", function () {
        run(function () {
          Admin.require(["Digital Banking Officer"]);
          App.addAudit(Admin.role(), "Export JSON", App.STORAGE_KEY, "Cadangan database diunduh.");
          App.save();
          const st = S();
          const env = { app: "cheeko-bank", schemaVersion: 3, exportedAt: new Date().toISOString(), simDate: st.simDate, db: st };
          const d = new Date();
          const p = function (n) { return String(n).padStart(2, "0"); };
          const name = "cheeko-backup-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + ".json";
          const blob = new Blob([JSON.stringify(env, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url; a.download = name;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
          UI.toast("Cadangan " + name + " diunduh.", "success");
        });
      });
      on($("#importJsonInput"), "change", Admin.readImport);
      on($("#importApplyBtn"), "click", function () {
        run(function () {
          Admin.require(["Digital Banking Officer"]);
          const p = Admin.pendingImport;
          if (!p) throw RuleError("Pilih berkas cadangan terlebih dahulu.");
          const role = Admin.role();
          App.replaceState(JSON.parse(JSON.stringify(p.env.db)));
          const st = S();
          st.activeCustomerId = null;
          Session.data.nasabah = null;
          Session.save();
          App.addAudit(role, "Import JSON", App.STORAGE_KEY, p.name + " · " + st.customers.length + " nasabah, " + st.transactions.length + " mutasi");
          const issues = E.verifyIntegrity();
          App.commit();
          Admin.pendingImport = null;
          const apply = $("#importApplyBtn");
          if (apply) apply.disabled = true;
          setText("#importPreview", "");
          const input = $("#importJsonInput");
          if (input) input.value = "";
          UI.toast(issues.length ? "Restore selesai, tetapi ada " + issues.length + " masalah integritas." : "Restore berhasil dan lolos pemeriksaan integritas.", issues.length ? "error" : "success");
        });
      });
      on($("#integrityBtn"), "click", function () {
        run(function () {
          const issues = E.verifyIntegrity();
          App.addAudit(Admin.role(), "Periksa Integritas", App.STORAGE_KEY, issues.length ? issues.length + " masalah" : "Lulus");
          App.save();
          const box = $("#integrityResult");
          if (box) box.textContent = issues.length ? issues.length + " masalah ditemukan: " + issues.slice(0, 6).join(" | ") : "Lulus: saldo bulat dan tidak negatif, mutasi cocok dengan saldo, relasi data valid.";
        });
      });
      on($("#factoryResetBtn"), "click", function () {
        run(function () {
          Admin.require(["Digital Banking Officer"]);
          const input = $("#factoryConfirmInput");
          if (!input || input.value !== "RESET") throw RuleError("Ketik RESET (huruf kapital) untuk melanjutkan.");
          const role = Admin.role();
          App.resetState();
          Session.startStaff(role);
          App.addAudit(role, "Reset Pabrik", App.STORAGE_KEY, "Database dikembalikan ke kondisi awal.");
          Admin.selectedApp = null;
          Admin.drafts = {};
          input.value = "";
          App.commit();
          UI.toast("Reset Pabrik selesai. Data demo dibuat ulang.", "success");
        });
      });
    },
    readImport: function (e) {
      const file = e.target.files && e.target.files[0];
      const prev = $("#importPreview");
      const apply = $("#importApplyBtn");
      Admin.pendingImport = null;
      if (apply) apply.disabled = true;
      if (!file) { if (prev) prev.textContent = ""; return; }
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const env = JSON.parse(String(reader.result));
          const db = env && env.db;
          if (!env || env.app !== "cheeko-bank") throw new Error("Bukan berkas cadangan Cheeko Bank.");
          if (env.schemaVersion !== 3) throw new Error("Versi skema " + env.schemaVersion + " tidak didukung (butuh 3).");
          if (!db || !Array.isArray(db.customers) || !Array.isArray(db.accounts) || !Array.isArray(db.transactions)) throw new Error("Struktur database tidak lengkap.");
          const badBal = db.accounts.filter(function (a) { return !Number.isInteger(a.balance) || a.balance < 0; });
          if (badBal.length) throw new Error(badBal.length + " rekening bersaldo tidak valid.");
          Admin.pendingImport = { env: env, name: file.name };
          if (prev) prev.textContent = file.name + ": " + db.customers.length + " nasabah, " + db.accounts.length + " rekening, " + db.transactions.length + " mutasi, " + (db.loans || []).length + " pengajuan, " + (db.auditLog || []).length + " audit. Tanggal simulasi " + fmtDate(db.simDate, false) + ", diekspor " + fmtDate(env.exportedAt) + ". Menerapkan akan MENGGANTI seluruh data saat ini.";
          if (apply) apply.disabled = false;
        } catch (err) {
          if (prev) prev.textContent = "Berkas ditolak: " + err.message;
        }
      };
      reader.onerror = function () { if (prev) prev.textContent = "Berkas tidak dapat dibaca."; };
      reader.readAsText(file);
    },
    renderBackup: function () { /* panel statis; pratinjau dan hasil integritas diisi saat aksi */ }
  };

  App.onAdminReady(function () { Admin.init(); });
  window.CheekoAdmin = Admin;

})();
