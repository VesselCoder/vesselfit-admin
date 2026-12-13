(function () {
  "use strict";

  var API_URL = "https://functions.yandexcloud.net/d4etiipheuend1karoir";
  var TOKEN_KEY = "vf_admin_token";
  var EXP_KEY = "vf_admin_exp";

  var NEWS_CAT_LABELS = {
    release: "Релиз",
    tech: "ИИ и облако",
    update: "Обновление",
    community: "Сообщество"
  };

  var AUDIT_ACTION_LABELS = {
    admin_login: "Вход в панель",
    user_updated: "Пользователь изменён",
    user_deleted: "Пользователь удалён",
    grant_created: "Выдана награда",
    grant_broadcast: "Массовый подарок",
    news_created: "Новость создана",
    news_updated: "Новость обновлена",
    news_deleted: "Новость удалена",
    config_updated: "Настройки сохранены"
  };

  var VIEW_META = {
    overview: {
      title: "Обзор и статистика",
      subtitle: "DAU, тренировки, стрики, баланс монет и состояние сервисов Yandex Cloud."
    },
    users: {
      title: "Пользователи и LiveOps",
      subtitle: "Стрики, тренировки, монеты, выдача бонусов через VesselFit SDK и управление доступом."
    },
    news: {
      title: "Новости сайта",
      subtitle: "Публикации синхронизируются с официальной страницей news.html без пересборки."
    },
    config: {
      title: "Управление приложением",
      subtitle: "Динамическая конфигурация Android-приложения: техработы, версии, реклама и зеркала ИИ."
    },
    audit: {
      title: "Журнал действий",
      subtitle: "История последних 80 административных операций в базе данных YDB."
    }
  };

  var state = {
    token: "",
    exp: 0,
    activeView: "overview",
    stats: null,
    service: null,
    config: null,
    users: [],
    userStatusFilter: "all",
    userSortBy: "last_seen",
    userQuery: "",
    grants: [],
    chartMode: "dau",
    news: [],
    newsFilter: "all",
    audit: [],
    confirmCallback: null,
    loading: false
  };

  var root = document.documentElement;
  var authScreen = document.getElementById("auth-screen");
  var adminShell = document.getElementById("admin-shell");
  var loginForm = document.getElementById("login-form");
  var passwordInput = document.getElementById("admin-password");
  var togglePasswordBtn = document.getElementById("toggle-password-btn");
  var loginError = document.getElementById("login-error");
  var loginSubmitBtn = document.getElementById("login-submit-btn");

  var sidebar = document.getElementById("sidebar");
  var sidebarBackdrop = document.getElementById("sidebar-backdrop");
  var mobileMenuBtn = document.getElementById("mobile-menu-btn");
  var sidebarCloseBtn = document.getElementById("sidebar-close-btn");

  var pageTitle = document.getElementById("page-title");
  var pageSubtitle = document.getElementById("page-subtitle");
  var lastSyncTime = document.getElementById("last-sync-time");
  var refreshBtn = document.getElementById("refresh-btn");
  var toastRegion = document.getElementById("toast-region");

  // =====================================================
  // Тема (Светлая #F8FAFC <-> Тёмная OLED #000000)
  // =====================================================
  var themeColorMeta = document.querySelector('meta[name="theme-color"]');
  var themeToggleLabel = document.getElementById("theme-toggle-label");

  function getEffectiveTheme() {
    var explicit = root.getAttribute("data-theme");
    if (explicit === "dark" || explicit === "light") return explicit;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function syncThemeUI() {
    var dark = getEffectiveTheme() === "dark";
    if (themeColorMeta) {
      themeColorMeta.setAttribute("content", dark ? "#000000" : "#F8FAFC");
    }
    if (themeToggleLabel) {
      themeToggleLabel.textContent = dark ? "Светлая тема" : "Тёмная OLED-тема";
    }
  }

  function toggleTheme() {
    var next = getEffectiveTheme() === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try {
      localStorage.setItem("vf-admin-theme", next);
    } catch (e) {}
    syncThemeUI();
  }

  syncThemeUI();
  var authThemeBtn = document.getElementById("auth-theme-toggle");
  var sideThemeBtn = document.getElementById("theme-toggle");
  if (authThemeBtn) authThemeBtn.addEventListener("click", toggleTheme);
  if (sideThemeBtn) sideThemeBtn.addEventListener("click", toggleTheme);

  // =====================================================
  // Toast-уведомления и форматирование дат
  // =====================================================
  function showToast(message, tone) {
    if (!toastRegion) return;
    var el = document.createElement("div");
    el.className = "toast-item" + (tone ? " is-" + tone : "");
    el.textContent = message;
    toastRegion.appendChild(el);
    window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3400);
  }

  function normalizeMs(ts) {
    if (!ts) return 0;
    return ts > 10000000000 ? ts : ts * 1000;
  }

  function formatDateTime(ts) {
    var ms = normalizeMs(ts);
    if (!ms) return "Не указано";
    try {
      return new Intl.DateTimeFormat("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      }).format(new Date(ms));
    } catch (e) {
      return new Date(ms).toLocaleString("ru-RU");
    }
  }

  function formatDateShort(isoDate) {
    var parts = String(isoDate || "").split("-");
    if (parts.length !== 3) return isoDate;
    return parts[2] + "." + parts[1];
  }

  function formatNewsDate(ts) {
    var ms = normalizeMs(ts);
    if (!ms) return "";
    try {
      return new Intl.DateTimeFormat("ru-RU", {
        day: "numeric",
        month: "long",
        year: "numeric"
      }).format(new Date(ms));
    } catch (e) {
      return new Date(ms).toLocaleDateString("ru-RU");
    }
  }

  // =====================================================
  // API-клиент (X-Admin-Token + admin_token в теле)
  // =====================================================
  function saveSession(token, exp) {
    state.token = token;
    state.exp = exp || 0;
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(EXP_KEY, String(state.exp));
    } catch (e) {}
  }

  function clearSession() {
    state.token = "";
    state.exp = 0;
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(EXP_KEY);
    } catch (e) {}
  }

  function restoreSession() {
    try {
      var tok = sessionStorage.getItem(TOKEN_KEY) || "";
      var exp = parseInt(sessionStorage.getItem(EXP_KEY) || "0", 10) || 0;
      var nowSec = Math.floor(Date.now() / 1000);
      if (tok && (!exp || exp > nowSec + 30)) {
        state.token = tok;
        state.exp = exp;
        return true;
      }
    } catch (e) {}
    return false;
  }

  function showAuthScreen(errorMessage) {
    clearSession();
    closeAllModals();
    if (adminShell) adminShell.setAttribute("hidden", "");
    if (authScreen) authScreen.removeAttribute("hidden");
    if (loginError) {
      if (errorMessage) {
        loginError.textContent = errorMessage;
        loginError.removeAttribute("hidden");
      } else {
        loginError.setAttribute("hidden", "");
      }
    }
    if (passwordInput) {
      passwordInput.value = "";
      passwordInput.focus();
    }
  }

  function showAdminShell() {
    if (authScreen) authScreen.setAttribute("hidden", "");
    if (adminShell) adminShell.removeAttribute("hidden");
  }

  function apiCall(action, payload, requireAuth) {
    var body = Object.assign({}, payload || {}, { action: action });
    var headers = { "Content-Type": "application/json", Accept: "application/json" };
    if (requireAuth !== false && state.token) {
      headers["X-Admin-Token"] = state.token;
      body.admin_token = state.token;
    }

    return fetch(API_URL, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body)
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return { success: false, error: "Некорректный ответ сервера (HTTP " + res.status + ")" };
          })
          .then(function (data) {
            if (res.status === 401 && requireAuth !== false) {
              showAuthScreen("Сессия истекла. Войдите снова.");
              throw new Error("Сессия истекла");
            }
            if (!res.ok || !data.success) {
              throw new Error(data.error || "Ошибка запроса (HTTP " + res.status + ")");
            }
            return data;
          });
      });
  }

  // =====================================================
  // Авторизация
  // =====================================================
  if (togglePasswordBtn && passwordInput) {
    togglePasswordBtn.addEventListener("click", function () {
      var isPwd = passwordInput.type === "password";
      passwordInput.type = isPwd ? "text" : "password";
      togglePasswordBtn.textContent = isPwd ? "Скрыть" : "Показать";
    });
  }

  if (loginForm) {
    loginForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var pw = passwordInput ? passwordInput.value : "";
      if (!pw) {
        if (loginError) {
          loginError.textContent = "Введите пароль администратора.";
          loginError.removeAttribute("hidden");
        }
        return;
      }

      if (loginError) loginError.setAttribute("hidden", "");
      if (loginSubmitBtn) {
        loginSubmitBtn.disabled = true;
        loginSubmitBtn.textContent = "Проверка...";
      }

      apiCall("admin_login", { password: pw }, false)
        .then(function (data) {
          saveSession(data.token, data.expires_at);
          if (passwordInput) passwordInput.value = "";
          showAdminShell();
          return loadAllData();
        })
        .catch(function (err) {
          if (loginError) {
            loginError.textContent = err.message || "Не удалось выполнить вход";
            loginError.removeAttribute("hidden");
          }
        })
        .finally(function () {
          if (loginSubmitBtn) {
            loginSubmitBtn.disabled = false;
            loginSubmitBtn.textContent = "Войти в панель";
          }
        });
    });
  }

  var logoutBtn = document.getElementById("logout-btn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", function () {
      closeSidebar();
      showAuthScreen("");
      showToast("Вы вышли из админ-панели");
    });
  }

  // =====================================================
  // Навигация и мобильный сайдбар
  // =====================================================
  function openSidebar() {
    if (!sidebar) return;
    sidebar.classList.add("is-open");
    if (sidebarBackdrop) sidebarBackdrop.removeAttribute("hidden");
    if (mobileMenuBtn) mobileMenuBtn.setAttribute("aria-expanded", "true");
  }

  function closeSidebar() {
    if (!sidebar) return;
    sidebar.classList.remove("is-open");
    if (sidebarBackdrop) sidebarBackdrop.setAttribute("hidden", "");
    if (mobileMenuBtn) mobileMenuBtn.setAttribute("aria-expanded", "false");
  }

  if (mobileMenuBtn) mobileMenuBtn.addEventListener("click", openSidebar);
  if (sidebarCloseBtn) sidebarCloseBtn.addEventListener("click", closeSidebar);
  if (sidebarBackdrop) sidebarBackdrop.addEventListener("click", closeSidebar);

  function switchView(viewName) {
    if (!VIEW_META[viewName]) return;
    state.activeView = viewName;

    document.querySelectorAll(".sidebar-nav .nav-item").forEach(function (btn) {
      var active = btn.getAttribute("data-view") === viewName;
      btn.classList.toggle("is-active", active);
      if (active) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });

    document.querySelectorAll(".view-section").forEach(function (sec) {
      if (sec.id === "view-" + viewName) {
        sec.removeAttribute("hidden");
      } else {
        sec.setAttribute("hidden", "");
      }
    });

    if (pageTitle) pageTitle.textContent = VIEW_META[viewName].title;
    if (pageSubtitle) pageSubtitle.textContent = VIEW_META[viewName].subtitle;
    closeSidebar();

    if (viewName === "audit") {
      loadAudit();
    } else if (viewName === "users") {
      loadUsers();
    } else if (viewName === "news") {
      loadNews();
    } else if (viewName === "config") {
      loadConfig();
    } else if (viewName === "overview") {
      loadOverview();
    }
  }

  document.querySelectorAll(".sidebar-nav .nav-item").forEach(function (btn) {
    btn.addEventListener("click", function () {
      switchView(btn.getAttribute("data-view"));
    });
  });

  document.querySelectorAll("[data-jump]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      switchView(btn.getAttribute("data-jump"));
    });
  });

  // =====================================================
  // Модальные окна
  // =====================================================
  function openModal(id) {
    var el = document.getElementById(id);
    if (el) el.removeAttribute("hidden");
  }

  function closeModal(id) {
    var el = document.getElementById(id);
    if (el) el.setAttribute("hidden", "");
  }

  function closeAllModals() {
    document.querySelectorAll(".modal-overlay").forEach(function (m) {
      m.setAttribute("hidden", "");
    });
    state.confirmCallback = null;
  }

  document.querySelectorAll("[data-close-modal]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      closeModal(btn.getAttribute("data-close-modal"));
    });
  });

  document.querySelectorAll(".modal-overlay").forEach(function (overlay) {
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) {
        overlay.setAttribute("hidden", "");
      }
    });
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      closeAllModals();
      closeSidebar();
    }
  });

  function openConfirm(title, message, onConfirm) {
    var tEl = document.getElementById("modal-confirm-title");
    var mEl = document.getElementById("modal-confirm-text");
    if (tEl) tEl.textContent = title;
    if (mEl) mEl.textContent = message;
    state.confirmCallback = onConfirm;
    openModal("modal-confirm");
  }

  var confirmOkBtn = document.getElementById("modal-confirm-ok");
  if (confirmOkBtn) {
    confirmOkBtn.addEventListener("click", function () {
      var cb = state.confirmCallback;
      closeModal("modal-confirm");
      state.confirmCallback = null;
      if (typeof cb === "function") cb();
    });
  }

  // =====================================================
  // Загрузка данных
  // =====================================================
  function updateSyncTimestamp() {
    if (!lastSyncTime) return;
    try {
      var str = new Intl.DateTimeFormat("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      }).format(new Date());
      lastSyncTime.textContent = "Обновлено в " + str;
    } catch (e) {
      lastSyncTime.textContent = "Синхронизировано";
    }
  }

  function loadOverview() {
    return apiCall("admin_stats").then(function (data) {
      state.stats = data.stats;
      state.service = data.service;
      state.config = data.app_config;
      renderOverview(data.stats, data.service, data.app_config, data.recent_audit || []);
      fillConfigForm(data.app_config);
      updateSyncTimestamp();
    });
  }

  function loadUsers() {
    return Promise.all([
      apiCall("admin_list_users", {
        query: state.userQuery,
        status: state.userStatusFilter,
        sort_by: state.userSortBy
      }),
      apiCall("admin_list_grants")
    ]).then(function (results) {
      state.users = (results[0] && results[0].users) || [];
      state.grants = (results[1] && results[1].grants) || [];
      renderUsersTable();
      renderGrantsTable();
      updateSyncTimestamp();
    });
  }

  function loadNews() {
    return apiCall("admin_list_news").then(function (data) {
      state.news = data.items || [];
      var badge = document.getElementById("nav-news-count");
      if (badge) badge.textContent = String(state.news.length);
      renderNewsList();
      updateSyncTimestamp();
    });
  }

  function loadConfig() {
    return apiCall("admin_get_config").then(function (data) {
      state.config = data.config;
      fillConfigForm(data.config);
      updateSyncTimestamp();
    });
  }

  function loadAudit() {
    return apiCall("admin_list_audit").then(function (data) {
      state.audit = data.events || [];
      renderAuditTable(state.audit, "audit-table-body", "audit-empty");
      updateSyncTimestamp();
    });
  }

  function loadAllData() {
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "Загрузка...";
    }
    return Promise.all([loadOverview(), loadUsers(), loadNews()])
      .catch(function (err) {
        if (err && err.message !== "Сессия истекла") {
          showToast(err.message || "Не удалось загрузить данные", "error");
        }
      })
      .finally(function () {
        if (refreshBtn) {
          refreshBtn.disabled = false;
          refreshBtn.textContent = "Обновить";
        }
      });
  }

  if (refreshBtn) {
    refreshBtn.addEventListener("click", function () {
      var task = loadAllData();
      if (state.activeView === "audit") {
        task.then(loadAudit);
      }
    });
  }

  // =====================================================
  // Рендер 1: Обзор и статистика + SVG график 14 дней
  // =====================================================
  function setStatusCell(id, text, toneClass) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.remove("tone-ok", "tone-warn", "tone-danger", "tone-muted");
    if (toneClass) el.classList.add(toneClass);
  }

  function renderOverview(stats, svc, cfg, recentAudit) {
    if (!stats) return;

    var total = stats.total_users || 0;
    var dau = stats.dau_today || 0;
    var wau = stats.wau_7d || 0;
    var mau = stats.mau_30d || 0;

    document.getElementById("kpi-dau-today").textContent = String(dau);
    document.getElementById("kpi-wau-mau").textContent = "WAU: " + wau + " · MAU: " + mau;

    document.getElementById("kpi-workouts-today").textContent = String(stats.workouts_today || 0);
    document.getElementById("kpi-workouts-total").textContent =
      "За 7 д: " + (stats.workouts_7d || 0) + " · Всего: " + (stats.workouts_total || 0);

    document.getElementById("kpi-active-streaks").textContent = String(stats.active_streaks_count || 0);
    document.getElementById("kpi-streak-detail").textContent =
      "Средний: " + (stats.avg_streak || 0) + " дн · Рекорд: " + (stats.max_streak || 0) + " дн";

    document.getElementById("kpi-total-users").textContent = String(total);
    document.getElementById("kpi-new-users").textContent =
      "+" + (stats.new_users_24h || 0) + " за 24 ч, +" + (stats.new_users_7d || 0) + " за 7 д";

    document.getElementById("kpi-coins-total").textContent = String(stats.total_coins_circulation || 0);
    document.getElementById("kpi-grants-pending").textContent =
      "Ожидают выдачи: " + (stats.pending_grants_count || 0);

    document.getElementById("kpi-food-scans").textContent = String(stats.food_scans_total || 0);
    document.getElementById("kpi-news-summary").textContent =
      "Сегодня: " + (stats.food_scans_today || 0) + " · Новостей: " + (stats.news_published || 0);

    var navUsers = document.getElementById("nav-users-count");
    var navNews = document.getElementById("nav-news-count");
    if (navUsers) navUsers.textContent = String(total);
    if (navNews) navNews.textContent = String(stats.news_total || 0);

    renderSelectedOverviewChart(stats);

    if (svc) {
      setStatusCell("svc-ydb", svc.ydb_connected ? "Подключена (Serverless)" : "Нет соединения", svc.ydb_connected ? "tone-ok" : "tone-danger");
      setStatusCell("svc-smtp", svc.smtp_configured ? "Активен (" + (svc.smtp_host || "SMTP") + ")" : "Не настроен", svc.smtp_configured ? "tone-ok" : "tone-warn");
    }
    if (cfg) {
      setStatusCell("svc-reg", cfg.registration_enabled ? "Открыта" : "Приостановлена", cfg.registration_enabled ? "tone-ok" : "tone-warn");
      setStatusCell("svc-maint", cfg.maintenance_mode ? "Включены техработы" : "Штатный режим", cfg.maintenance_mode ? "tone-danger" : "tone-ok");
      setStatusCell("svc-version", "v" + (cfg.latest_version_name || "2.7.12") + " (код " + (cfg.latest_version_code || 33) + ", мин " + (cfg.min_version_code || 28) + ")", "");
      setStatusCell(
        "svc-ads",
        cfg.ads_enabled ? "Включена, +" + (cfg.rewarded_ad_coins || 0) + " монет" : "Отключена",
        cfg.ads_enabled ? "tone-ok" : "tone-muted"
      );
    }

    renderAuditTable((recentAudit || []).slice(0, 6), "overview-audit-body", "overview-audit-empty");
  }

  function renderSelectedOverviewChart(stats) {
    if (!stats) return;
    var titleEl = document.getElementById("overview-chart-title");
    var summaryEl = document.getElementById("chart-30d-summary");
    var activity = stats.activity_by_day || [];
    var series = [];

    if (state.chartMode === "workouts") {
      if (titleEl) titleEl.textContent = "Тренировки за 14 дней";
      if (summaryEl) summaryEl.textContent = "Всего: " + (stats.workouts_total || 0);
      series = activity.map(function (pt) {
        return { date: pt.date, count: pt.workouts || 0 };
      });
    } else if (state.chartMode === "registrations") {
      if (titleEl) titleEl.textContent = "Регистрации за 14 дней";
      if (summaryEl) summaryEl.textContent = "За 30 дней: " + (stats.new_users_30d || 0);
      series = stats.registrations_by_day || [];
    } else {
      if (titleEl) titleEl.textContent = "DAU за 14 дней";
      if (summaryEl) summaryEl.textContent = "MAU 30 дн: " + (stats.mau_30d || 0);
      series = activity.map(function (pt) {
        return { date: pt.date, count: pt.dau || 0 };
      });
    }

    renderRegistrationsChart(series);
  }

  document.querySelectorAll("#overview-chart-tabs .seg-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      state.chartMode = tab.getAttribute("data-chart-mode") || "dau";
      document.querySelectorAll("#overview-chart-tabs .seg-tab").forEach(function (t) {
        var active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      renderSelectedOverviewChart(state.stats);
    });
  });

  function renderRegistrationsChart(series) {
    var wrap = document.getElementById("registrations-chart");
    if (!wrap) return;
    wrap.textContent = "";

    var width = 640;
    var height = 224;
    var padLeft = 28;
    var padRight = 12;
    var padTop = 26;
    var padBottom = 34;
    var innerW = width - padLeft - padRight;
    var innerH = height - padTop - padBottom;

    var rawMax = 0;
    series.forEach(function (pt) {
      if ((pt.count || 0) > rawMax) rawMax = pt.count;
    });
    var maxVal = rawMax <= 2 ? 2 : (rawMax % 2 === 0 ? rawMax : rawMax + 1);

    var svgNS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "chart-svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);

    // 3 горизонтальные направляющие линии
    [0, 0.5, 1].forEach(function (ratio) {
      var y = padTop + innerH * (1 - ratio);
      var line = document.createElementNS(svgNS, "line");
      line.setAttribute("class", "chart-grid-line");
      line.setAttribute("x1", String(padLeft));
      line.setAttribute("x2", String(width - padRight));
      line.setAttribute("y1", String(Math.round(y)));
      line.setAttribute("y2", String(Math.round(y)));
      svg.appendChild(line);

      var tickVal = Math.round(maxVal * ratio);
      var label = document.createElementNS(svgNS, "text");
      label.setAttribute("class", "chart-axis-text");
      label.setAttribute("x", "0");
      label.setAttribute("y", String(Math.round(y + 4)));
      label.textContent = String(tickVal);
      svg.appendChild(label);
    });

    var n = Math.max(1, series.length);
    var slotW = innerW / n;
    var barW = Math.max(12, Math.min(28, slotW - 10));

    series.forEach(function (pt, idx) {
      var count = pt.count || 0;
      var barH = count > 0 ? Math.max(6, Math.round((count / maxVal) * innerH)) : 4;
      var x = padLeft + idx * slotW + (slotW - barW) / 2;
      var y = padTop + innerH - barH;

      var rect = document.createElementNS(svgNS, "rect");
      rect.setAttribute("class", "chart-bar" + (count === 0 ? " is-zero" : ""));
      rect.setAttribute("x", String(Math.round(x)));
      rect.setAttribute("y", String(Math.round(y)));
      rect.setAttribute("width", String(Math.round(barW)));
      rect.setAttribute("height", String(barH));
      rect.setAttribute("rx", "5");

      var titleNode = document.createElementNS(svgNS, "title");
      titleNode.textContent = formatDateShort(pt.date) + ": " + count;
      rect.appendChild(titleNode);
      svg.appendChild(rect);

      if (count > 0) {
        var valText = document.createElementNS(svgNS, "text");
        valText.setAttribute("class", "chart-val-text");
        valText.setAttribute("x", String(Math.round(x + barW / 2)));
        valText.setAttribute("y", String(Math.round(y - 6)));
        valText.setAttribute("text-anchor", "middle");
        valText.textContent = String(count);
        svg.appendChild(valText);
      }

      if ((n - 1 - idx) % 2 === 0) {
        var axisText = document.createElementNS(svgNS, "text");
        axisText.setAttribute("class", "chart-axis-text");
        axisText.setAttribute("x", String(Math.round(x + barW / 2)));
        axisText.setAttribute("y", String(height - 8));
        axisText.setAttribute("text-anchor", "middle");
        axisText.textContent = formatDateShort(pt.date);
        svg.appendChild(axisText);
      }
    });

    wrap.appendChild(svg);
  }

  // =====================================================
  // Рендер 2: Пользователи (стрики, тренировки, монеты, LiveOps)
  // =====================================================
  function renderUsersTable() {
    var tbody = document.getElementById("users-table-body");
    var emptyEl = document.getElementById("users-empty");
    if (!tbody) return;
    tbody.textContent = "";

    if (!state.users.length) {
      if (emptyEl) emptyEl.removeAttribute("hidden");
      return;
    }
    if (emptyEl) emptyEl.setAttribute("hidden", "");

    state.users.forEach(function (u) {
      var tr = document.createElement("tr");

      // Пользователь (email + имя + версия/устройство)
      var tdUser = document.createElement("td");
      var cell = document.createElement("div");
      cell.className = "user-cell";
      var em = document.createElement("span");
      em.className = "user-email";
      em.textContent = u.email;
      cell.appendChild(em);
      if (u.display_name) {
        var nm = document.createElement("span");
        nm.className = "user-name";
        nm.textContent = u.display_name;
        cell.appendChild(nm);
      }
      var metaParts = [];
      if (u.app_version) metaParts.push("v" + u.app_version);
      if (u.device_model) metaParts.push(u.device_model);
      if (u.note) metaParts.push("Заметка: " + u.note);
      if (metaParts.length) {
        var ml = document.createElement("span");
        ml.className = "user-meta-line";
        ml.textContent = metaParts.join(" · ");
        cell.appendChild(ml);
      }
      tdUser.appendChild(cell);
      tr.appendChild(tdUser);

      // Стрик
      var tdStreak = document.createElement("td");
      tdStreak.className = "tabular";
      var sCell = document.createElement("div");
      sCell.className = "metric-cell";
      var sMain = document.createElement("span");
      sMain.className = "metric-main" + ((u.streak_count || 0) > 0 ? " is-streak" : "");
      sMain.textContent = (u.streak_count || 0) + " дн";
      var sSub = document.createElement("span");
      sSub.className = "metric-sub";
      sSub.textContent = "Рекорд: " + (u.max_streak || 0) + " дн";
      sCell.appendChild(sMain);
      sCell.appendChild(sSub);
      tdStreak.appendChild(sCell);
      tr.appendChild(tdStreak);

      // Тренировки и сканы еды
      var tdWork = document.createElement("td");
      tdWork.className = "tabular";
      var wCell = document.createElement("div");
      wCell.className = "metric-cell";
      var wMain = document.createElement("span");
      wMain.className = "metric-main";
      wMain.textContent = String(u.workouts_total || 0);
      var wSub = document.createElement("span");
      wSub.className = "metric-sub";
      wSub.textContent = "Сегодня: " + (u.workouts_today || 0) + " · Еда: " + (u.food_scans_total || 0);
      wCell.appendChild(wMain);
      wCell.appendChild(wSub);
      tdWork.appendChild(wCell);
      tr.appendChild(tdWork);

      // Монеты (+ ожидающие в очереди)
      var tdCoins = document.createElement("td");
      tdCoins.className = "tabular";
      var cCell = document.createElement("div");
      cCell.className = "metric-cell";
      var cMain = document.createElement("span");
      cMain.className = "metric-main is-coins";
      cMain.textContent = String(u.fit_coins || 0);
      var cSub = document.createElement("span");
      cSub.className = "metric-sub";
      if (u.pending_coins) {
        cSub.textContent = (u.pending_coins > 0 ? "+" : "") + u.pending_coins + " в очереди";
      } else {
        cSub.textContent = "XP: " + (u.user_xp || 0);
      }
      cCell.appendChild(cMain);
      cCell.appendChild(cSub);
      tdCoins.appendChild(cCell);
      tr.appendChild(tdCoins);

      // Активность (последний визит + регистрация)
      var tdSeen = document.createElement("td");
      tdSeen.className = "tabular";
      var aCell = document.createElement("div");
      aCell.className = "metric-cell";
      var aMain = document.createElement("span");
      aMain.className = "metric-main";
      aMain.textContent = u.last_seen_at ? formatDateTime(u.last_seen_at) : "Нет синка SDK";
      var aSub = document.createElement("span");
      aSub.className = "metric-sub";
      aSub.textContent = "Рег: " + formatDateTime(u.created_at);
      aCell.appendChild(aMain);
      aCell.appendChild(aSub);
      tdSeen.appendChild(aCell);
      tr.appendChild(tdSeen);

      // Статус
      var tdStatus = document.createElement("td");
      var st = document.createElement("span");
      st.className = "status-cell " + (u.is_blocked ? "status-blocked" : "status-active");
      st.textContent = u.is_blocked ? "Заблокирован" : "Активен";
      tdStatus.appendChild(st);
      tr.appendChild(tdStatus);

      // Действия
      var tdAct = document.createElement("td");
      tdAct.className = "col-actions";
      var actionsWrap = document.createElement("div");
      actionsWrap.className = "row-actions";

      var grantBtn = document.createElement("button");
      grantBtn.type = "button";
      grantBtn.className = "row-action-btn is-accent";
      grantBtn.textContent = "Монеты";
      grantBtn.addEventListener("click", function () {
        openGrantModal(u.email, u.display_name || u.email);
      });
      actionsWrap.appendChild(grantBtn);

      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "row-action-btn";
      editBtn.textContent = "Изменить";
      editBtn.addEventListener("click", function () {
        openUserModal(u);
      });
      actionsWrap.appendChild(editBtn);

      var blockBtn = document.createElement("button");
      blockBtn.type = "button";
      blockBtn.className = "row-action-btn " + (u.is_blocked ? "is-ok" : "is-warn");
      blockBtn.textContent = u.is_blocked ? "Разблокировать" : "Ограничить";
      blockBtn.addEventListener("click", function () {
        toggleUserBlock(u);
      });
      actionsWrap.appendChild(blockBtn);

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "row-action-btn is-danger";
      delBtn.textContent = "Удалить";
      delBtn.addEventListener("click", function () {
        openConfirm(
          "Удалить пользователя?",
          "Учётная запись " + u.email + ", телеметрия и все её коды подтверждения будут удалены из YDB без возможности восстановления.",
          function () {
            deleteUser(u.email);
          }
        );
      });
      actionsWrap.appendChild(delBtn);

      tdAct.appendChild(actionsWrap);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  }

  function renderGrantsTable() {
    var tbody = document.getElementById("grants-table-body");
    var emptyEl = document.getElementById("grants-empty");
    var metaEl = document.getElementById("grants-total-meta");
    if (!tbody) return;
    tbody.textContent = "";
    if (metaEl) metaEl.textContent = "Всего: " + state.grants.length;

    if (!state.grants.length) {
      if (emptyEl) emptyEl.removeAttribute("hidden");
      return;
    }
    if (emptyEl) emptyEl.setAttribute("hidden", "");

    state.grants.slice(0, 40).forEach(function (g) {
      var tr = document.createElement("tr");

      var tdDate = document.createElement("td");
      tdDate.className = "tabular";
      tdDate.textContent = formatDateTime(g.created_at);
      tr.appendChild(tdDate);

      var tdUser = document.createElement("td");
      tdUser.textContent = g.email || "";
      tr.appendChild(tdUser);

      var tdReward = document.createElement("td");
      tdReward.className = "tabular";
      var parts = [];
      if (g.coins_delta) parts.push((g.coins_delta > 0 ? "+" : "") + g.coins_delta + " монет");
      if (g.streak_delta) parts.push((g.streak_delta > 0 ? "+" : "") + g.streak_delta + " дн стрика");
      if (g.freezes_delta) parts.push("+" + g.freezes_delta + " заморозка");
      tdReward.textContent = parts.join(" · ") || "0";
      tr.appendChild(tdReward);

      var tdReason = document.createElement("td");
      tdReason.textContent = g.reason || "";
      tr.appendChild(tdReason);

      var tdSt = document.createElement("td");
      var st = document.createElement("span");
      st.className = "status-cell " + (g.claimed ? "status-active" : "status-pinned");
      st.textContent = g.claimed ? "Получено (" + formatDateTime(g.claimed_at) + ")" : "Ожидает входа";
      tdSt.appendChild(st);
      tr.appendChild(tdSt);

      tbody.appendChild(tr);
    });
  }

  function openGrantModal(email, label) {
    document.getElementById("grant-target-email").value = email;
    document.getElementById("grant-target-label").textContent =
      email === "__ALL__" ? "Получатель: Все пользователи VesselFit (" + state.users.length + ")" : "Получатель: " + label + (label !== email ? " (" + email + ")" : "");
    document.getElementById("grant-coins").value = "100";
    document.getElementById("grant-streak").value = "0";
    document.getElementById("grant-freezes").value = "0";
    document.getElementById("grant-reason").value = "Подарок от команды VesselFit!";
    openModal("modal-grant");
  }

  document.querySelectorAll("#grant-coin-presets .preset-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var val = btn.getAttribute("data-coins") || "100";
      var inp = document.getElementById("grant-coins");
      if (inp) inp.value = val;
    });
  });

  var grantAllBtn = document.getElementById("grant-all-btn");
  if (grantAllBtn) {
    grantAllBtn.addEventListener("click", function () {
      openGrantModal("__ALL__", "Все пользователи");
    });
  }

  var grantForm = document.getElementById("grant-form");
  if (grantForm) {
    grantForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var submitBtn = document.getElementById("grant-submit-btn");
      var targetEmail = document.getElementById("grant-target-email").value;
      var coinsDelta = parseInt(document.getElementById("grant-coins").value, 10) || 0;
      var streakDelta = parseInt(document.getElementById("grant-streak").value, 10) || 0;
      var freezesDelta = parseInt(document.getElementById("grant-freezes").value, 10) || 0;
      var reason = document.getElementById("grant-reason").value.trim() || "Подарок от команды VesselFit!";

      if (coinsDelta === 0 && streakDelta === 0 && freezesDelta === 0) {
        showToast("Укажите монеты, стрик или заморозки", "error");
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      apiCall("admin_grant_reward", {
        email: targetEmail,
        coins_delta: coinsDelta,
        streak_delta: streakDelta,
        freezes_delta: freezesDelta,
        reason: reason
      })
        .then(function (data) {
          closeModal("modal-grant");
          showToast(data.message || "Награда поставлена в очередь", "success");
          return Promise.all([loadUsers(), loadOverview()]);
        })
        .catch(function (err) {
          showToast(err.message || "Не удалось выдать награду", "error");
        })
        .finally(function () {
          if (submitBtn) submitBtn.disabled = false;
        });
    });
  }

  var usersSortSelect = document.getElementById("users-sort");
  if (usersSortSelect) {
    usersSortSelect.addEventListener("change", function () {
      state.userSortBy = usersSortSelect.value || "last_seen";
      loadUsers();
    });
  }

  function openUserModal(u) {
    document.getElementById("edit-user-email").value = u.email;
    document.getElementById("edit-user-email-label").textContent = u.email;
    document.getElementById("edit-user-name").value = u.display_name || "";
    document.getElementById("edit-user-note").value = u.note || "";
    document.getElementById("edit-user-blocked").checked = Boolean(u.is_blocked);
    openModal("modal-user");
  }

  function toggleUserBlock(u) {
    apiCall("admin_update_user", {
      email: u.email,
      is_blocked: !u.is_blocked
    })
      .then(function () {
        showToast(u.is_blocked ? "Аккаунт разблокирован" : "Аккаунт ограничен", "success");
        return Promise.all([loadUsers(), loadOverview()]);
      })
      .catch(function (err) {
        showToast(err.message || "Не удалось обновить статус", "error");
      });
  }

  function deleteUser(email) {
    apiCall("admin_delete_user", { email: email })
      .then(function () {
        showToast("Пользователь " + email + " удалён", "success");
        return Promise.all([loadUsers(), loadOverview()]);
      })
      .catch(function (err) {
        showToast(err.message || "Не удалось удалить пользователя", "error");
      });
  }

  var userEditForm = document.getElementById("user-edit-form");
  if (userEditForm) {
    userEditForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var saveBtn = document.getElementById("save-user-btn");
      if (saveBtn) saveBtn.disabled = true;

      apiCall("admin_update_user", {
        email: document.getElementById("edit-user-email").value,
        display_name: document.getElementById("edit-user-name").value.trim(),
        note: document.getElementById("edit-user-note").value.trim(),
        is_blocked: document.getElementById("edit-user-blocked").checked
      })
        .then(function () {
          closeModal("modal-user");
          showToast("Данные пользователя сохранены", "success");
          return Promise.all([loadUsers(), loadOverview()]);
        })
        .catch(function (err) {
          showToast(err.message || "Ошибка сохранения", "error");
        })
        .finally(function () {
          if (saveBtn) saveBtn.disabled = false;
        });
    });
  }

  var searchTimer = 0;
  var usersSearchInput = document.getElementById("users-search");
  if (usersSearchInput) {
    usersSearchInput.addEventListener("input", function () {
      state.userQuery = usersSearchInput.value.trim();
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () {
        loadUsers();
      }, 220);
    });
  }

  document.querySelectorAll("#users-status-tabs .seg-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      state.userStatusFilter = tab.getAttribute("data-user-status") || "all";
      document.querySelectorAll("#users-status-tabs .seg-tab").forEach(function (t) {
        var active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      loadUsers();
    });
  });

  var exportCsvBtn = document.getElementById("export-csv-btn");
  if (exportCsvBtn) {
    exportCsvBtn.addEventListener("click", function () {
      if (!state.users.length) {
        showToast("Нет пользователей для экспорта");
        return;
      }
      var rows = [["email", "display_name", "streak", "max_streak", "workouts_total", "workouts_today", "fit_coins", "food_scans", "app_version", "last_seen", "status", "note"]];
      state.users.forEach(function (u) {
        rows.push([
          u.email || "",
          u.display_name || "",
          u.streak_count || 0,
          u.max_streak || 0,
          u.workouts_total || 0,
          u.workouts_today || 0,
          u.fit_coins || 0,
          u.food_scans_total || 0,
          u.app_version || "",
          formatDateTime(u.last_seen_at),
          u.is_blocked ? "blocked" : "active",
          u.note || ""
        ]);
      });
      var csv = "\uFEFF" + rows
        .map(function (r) {
          return r
            .map(function (cell) {
              return '"' + String(cell).replace(/"/g, '""') + '"';
            })
            .join(";");
        })
        .join("\r\n");

      var blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "vesselfit-users-" + new Date().toISOString().slice(0, 10) + ".csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast("Файл CSV сохранён", "success");
    });
  }

  // =====================================================
  // Рендер 3: Новости сайта (CRUD + живая публикация)
  // =====================================================
  function renderNewsList() {
    var listEl = document.getElementById("news-admin-list");
    var emptyEl = document.getElementById("news-admin-empty");
    if (!listEl) return;
    listEl.textContent = "";

    var filtered = state.news.filter(function (item) {
      if (state.newsFilter === "published") return Boolean(item.published);
      if (state.newsFilter === "draft") return !item.published;
      return true;
    });

    if (!filtered.length) {
      if (emptyEl) emptyEl.removeAttribute("hidden");
      return;
    }
    if (emptyEl) emptyEl.setAttribute("hidden", "");

    filtered.forEach(function (item) {
      var row = document.createElement("article");
      row.className = "news-admin-item";

      var mainCol = document.createElement("div");

      var meta = document.createElement("div");
      meta.className = "news-admin-meta";

      var dt = document.createElement("time");
      dt.className = "news-admin-date tabular";
      dt.textContent = formatNewsDate(item.created_at);
      meta.appendChild(dt);

      var cat = document.createElement("span");
      cat.textContent = NEWS_CAT_LABELS[item.category] || "Новости";
      meta.appendChild(cat);

      var st = document.createElement("span");
      st.className = "status-cell " + (item.published ? "status-active" : "status-draft");
      st.textContent = item.published ? "Опубликовано" : "Черновик";
      meta.appendChild(st);

      if (item.pinned) {
        var pin = document.createElement("span");
        pin.className = "status-cell status-pinned";
        pin.textContent = "Закреплено";
        meta.appendChild(pin);
      }

      mainCol.appendChild(meta);

      var h3 = document.createElement("h3");
      h3.className = "news-admin-title";
      h3.textContent = item.title || "";
      mainCol.appendChild(h3);

      var p = document.createElement("p");
      p.className = "news-admin-body";
      p.textContent = item.body || "";
      mainCol.appendChild(p);

      var actionsCol = document.createElement("div");
      actionsCol.className = "news-admin-actions";

      var togglePubBtn = document.createElement("button");
      togglePubBtn.type = "button";
      togglePubBtn.className = "row-action-btn " + (item.published ? "is-warn" : "is-ok");
      togglePubBtn.textContent = item.published ? "Скрыть в черновик" : "Опубликовать";
      togglePubBtn.addEventListener("click", function () {
        apiCall("admin_save_news", {
          id: item.id,
          title: item.title,
          body: item.body,
          category: item.category,
          published: !item.published,
          pinned: item.pinned
        })
          .then(function () {
            showToast(item.published ? "Новость скрыта с сайта" : "Новость опубликована на сайте", "success");
            return Promise.all([loadNews(), loadOverview()]);
          })
          .catch(function (err) {
            showToast(err.message || "Не удалось изменить статус", "error");
          });
      });
      actionsCol.appendChild(togglePubBtn);

      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "row-action-btn";
      editBtn.textContent = "Изменить";
      editBtn.addEventListener("click", function () {
        openNewsModal(item);
      });
      actionsCol.appendChild(editBtn);

      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "row-action-btn is-danger";
      delBtn.textContent = "Удалить";
      delBtn.addEventListener("click", function () {
        openConfirm(
          "Удалить новость?",
          "Публикация «" + item.title + "» будет удалена из базы и исчезнет со страницы news.html.",
          function () {
            apiCall("admin_delete_news", { id: item.id })
              .then(function () {
                showToast("Новость удалена", "success");
                return Promise.all([loadNews(), loadOverview()]);
              })
              .catch(function (err) {
                showToast(err.message || "Не удалось удалить новость", "error");
              });
          }
        );
      });
      actionsCol.appendChild(delBtn);

      row.appendChild(mainCol);
      row.appendChild(actionsCol);
      listEl.appendChild(row);
    });
  }

  var newsBodyTextarea = document.getElementById("edit-news-body");
  var newsBodyCounter = document.getElementById("news-body-counter");

  function syncNewsBodyCounter() {
    if (!newsBodyTextarea || !newsBodyCounter) return;
    newsBodyCounter.textContent = String(newsBodyTextarea.value.length) + " / 4000";
  }
  if (newsBodyTextarea) {
    newsBodyTextarea.addEventListener("input", syncNewsBodyCounter);
  }

  function openNewsModal(item) {
    var isEdit = Boolean(item && item.id);
    document.getElementById("modal-news-title").textContent = isEdit ? "Редактировать новость" : "Новая публикация";
    document.getElementById("edit-news-id").value = isEdit ? item.id : "";
    document.getElementById("edit-news-title").value = isEdit ? item.title : "";
    document.getElementById("edit-news-category").value = isEdit ? (item.category || "release") : "release";
    document.getElementById("edit-news-body").value = isEdit ? item.body : "";
    document.getElementById("edit-news-published").checked = isEdit ? Boolean(item.published) : true;
    document.getElementById("edit-news-pinned").checked = isEdit ? Boolean(item.pinned) : false;
    syncNewsBodyCounter();
    openModal("modal-news");
    document.getElementById("edit-news-title").focus();
  }

  var addNewsBtn = document.getElementById("add-news-btn");
  if (addNewsBtn) {
    addNewsBtn.addEventListener("click", function () {
      openNewsModal(null);
    });
  }

  document.querySelectorAll("#news-status-tabs .seg-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      state.newsFilter = tab.getAttribute("data-news-filter") || "all";
      document.querySelectorAll("#news-status-tabs .seg-tab").forEach(function (t) {
        var active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      renderNewsList();
    });
  });

  var newsEditForm = document.getElementById("news-edit-form");
  if (newsEditForm) {
    newsEditForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var saveBtn = document.getElementById("save-news-btn");
      var title = document.getElementById("edit-news-title").value.trim();
      var body = document.getElementById("edit-news-body").value.trim();
      if (title.length < 3) {
        showToast("Заголовок должен быть не короче 3 символов", "error");
        return;
      }
      if (body.length < 5) {
        showToast("Текст новости должен быть не короче 5 символов", "error");
        return;
      }

      if (saveBtn) saveBtn.disabled = true;
      apiCall("admin_save_news", {
        id: document.getElementById("edit-news-id").value,
        title: title,
        body: body,
        category: document.getElementById("edit-news-category").value,
        published: document.getElementById("edit-news-published").checked,
        pinned: document.getElementById("edit-news-pinned").checked
      })
        .then(function () {
          closeModal("modal-news");
          showToast("Новость сохранена", "success");
          return Promise.all([loadNews(), loadOverview()]);
        })
        .catch(function (err) {
          showToast(err.message || "Не удалось сохранить новость", "error");
        })
        .finally(function () {
          if (saveBtn) saveBtn.disabled = false;
        });
    });
  }

  // =====================================================
  // Рендер 4: Конфигурация приложения
  // =====================================================
  function fillConfigForm(cfg) {
    if (!cfg) return;
    document.getElementById("cfg-maintenance-mode").checked = Boolean(cfg.maintenance_mode);
    document.getElementById("cfg-maintenance-message").value = cfg.maintenance_message || "";
    document.getElementById("cfg-registration-enabled").checked = Boolean(cfg.registration_enabled);
    document.getElementById("cfg-min-version-code").value = String(cfg.min_version_code || 28);
    document.getElementById("cfg-latest-version-code").value = String(cfg.latest_version_code || 31);
    document.getElementById("cfg-latest-version-name").value = cfg.latest_version_name || "2.7.10";
    document.getElementById("cfg-rustore-url").value = cfg.rustore_url || "";
    document.getElementById("cfg-ads-enabled").checked = Boolean(cfg.ads_enabled);
    document.getElementById("cfg-interstitial-enabled").checked = Boolean(cfg.interstitial_enabled);
    document.getElementById("cfg-rewarded-coins").value = String(cfg.rewarded_ad_coins != null ? cfg.rewarded_ad_coins : 50);
    document.getElementById("cfg-announcement-enabled").checked = Boolean(cfg.announcement_enabled);
    document.getElementById("cfg-announcement-title").value = cfg.announcement_title || "";
    document.getElementById("cfg-announcement-text").value = cfg.announcement_text || "";
    document.getElementById("cfg-manifest-primary").value = cfg.model_manifest_primary_url || "";
    document.getElementById("cfg-manifest-mirror").value = cfg.model_manifest_mirror_url || "";

    var updLabel = document.getElementById("cfg-updated-label");
    if (updLabel) {
      updLabel.textContent = cfg.updated_at ? "Последнее сохранение: " + formatDateTime(cfg.updated_at) : "Используются базовые значения";
    }
  }

  var configForm = document.getElementById("config-form");
  if (configForm) {
    configForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var saveBtn = document.getElementById("save-config-btn");
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = "Сохранение...";
      }

      var payloadCfg = {
        maintenance_mode: document.getElementById("cfg-maintenance-mode").checked,
        maintenance_message: document.getElementById("cfg-maintenance-message").value.trim(),
        registration_enabled: document.getElementById("cfg-registration-enabled").checked,
        min_version_code: parseInt(document.getElementById("cfg-min-version-code").value, 10) || 28,
        latest_version_code: parseInt(document.getElementById("cfg-latest-version-code").value, 10) || 31,
        latest_version_name: document.getElementById("cfg-latest-version-name").value.trim() || "2.7.10",
        rustore_url: document.getElementById("cfg-rustore-url").value.trim(),
        ads_enabled: document.getElementById("cfg-ads-enabled").checked,
        interstitial_enabled: document.getElementById("cfg-interstitial-enabled").checked,
        rewarded_ad_coins: Math.max(0, parseInt(document.getElementById("cfg-rewarded-coins").value, 10) || 0),
        announcement_enabled: document.getElementById("cfg-announcement-enabled").checked,
        announcement_title: document.getElementById("cfg-announcement-title").value.trim(),
        announcement_text: document.getElementById("cfg-announcement-text").value.trim(),
        model_manifest_primary_url: document.getElementById("cfg-manifest-primary").value.trim(),
        model_manifest_mirror_url: document.getElementById("cfg-manifest-mirror").value.trim()
      };

      apiCall("admin_save_config", { config: payloadCfg })
        .then(function (data) {
          state.config = data.config;
          fillConfigForm(data.config);
          showToast("Конфигурация приложения сохранена", "success");
          return loadOverview();
        })
        .catch(function (err) {
          showToast(err.message || "Не удалось сохранить конфигурацию", "error");
        })
        .finally(function () {
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = "Сохранить настройки";
          }
        });
    });
  }

  // =====================================================
  // Рендер 5: Журнал действий (Audit Log)
  // =====================================================
  function renderAuditTable(events, tbodyId, emptyId) {
    var tbody = document.getElementById(tbodyId);
    var emptyEl = document.getElementById(emptyId);
    if (!tbody) return;
    tbody.textContent = "";

    if (!events || !events.length) {
      if (emptyEl) emptyEl.removeAttribute("hidden");
      return;
    }
    if (emptyEl) emptyEl.setAttribute("hidden", "");

    events.forEach(function (ev) {
      var tr = document.createElement("tr");

      var tdTime = document.createElement("td");
      tdTime.className = "tabular";
      tdTime.textContent = formatDateTime(ev.created_at);
      tr.appendChild(tdTime);

      var tdAct = document.createElement("td");
      tdAct.textContent = AUDIT_ACTION_LABELS[ev.action] || ev.action || "";
      tr.appendChild(tdAct);

      var tdTarget = document.createElement("td");
      tdTarget.className = "tabular";
      tdTarget.textContent = ev.target || "";
      tr.appendChild(tdTarget);

      var tdDet = document.createElement("td");
      tdDet.textContent = ev.details || "";
      tr.appendChild(tdDet);

      tbody.appendChild(tr);
    });
  }

  // =====================================================
  // Старт приложения
  // =====================================================
  if (restoreSession()) {
    showAdminShell();
    loadAllData();
  } else {
    showAuthScreen("");
  }
})();
