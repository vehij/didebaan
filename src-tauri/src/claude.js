// Injected into the claude.ai pages Didebaan opens (one cookie store per account). It reads the same
// usage numbers the Settings › Usage page shows and hands them back by navigating to a URL the app
// intercepts; nothing is sent anywhere else. MODE is "login" (visible window, waits until the person
// has signed in) or "poll" (hidden window, gives up quickly when the session has expired).
(function () {
  if (window.top !== window || location.hostname !== 'claude.ai' || window.__didebaan) return;
  window.__didebaan = true;
  var MODE = '__MODE__';
  var tries = 0;

  function done(result) {
    location.href = 'https://didebaan.result/#' + encodeURIComponent(JSON.stringify(result));
  }

  function get(path) {
    return fetch(path, { credentials: 'include', headers: { Accept: 'application/json' } }).then(function (res) {
      if (!res.ok) {
        var err = new Error('HTTP ' + res.status);
        err.status = res.status;
        throw err;
      }
      return res.json();
    });
  }

  function findEmail(value, depth) {
    if (depth > 4 || value === null || typeof value !== 'object') return null;
    var keys = Object.keys(value);
    for (var i = 0; i < keys.length; i++) {
      var v = value[keys[i]];
      if (/email/i.test(keys[i]) && typeof v === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return v.toLowerCase();
    }
    for (var j = 0; j < keys.length; j++) {
      var found = findEmail(value[keys[j]], depth + 1);
      if (found) return found;
    }
    return null;
  }

  async function read() {
    var orgs = await get('/api/organizations');
    if (!Array.isArray(orgs)) throw new Error('unexpected organizations response');
    var account = await get('/api/account').catch(function () {
      return null;
    });
    var usage = {};
    for (var i = 0; i < orgs.length; i++) {
      if (!orgs[i] || !orgs[i].uuid) continue;
      try {
        usage[orgs[i].uuid] = await get('/api/organizations/' + orgs[i].uuid + '/usage');
      } catch (e) {
        // An organization without usage numbers is skipped.
      }
    }
    return {
      ok: true,
      email: findEmail(account, 0) || findEmail(orgs, 0),
      orgs: orgs.map(function (o) {
        return { uuid: o.uuid, name: o.name, rate_limit_tier: o.rate_limit_tier, capabilities: o.capabilities };
      }),
      usage: usage,
    };
  }

  async function attempt() {
    // While the sign-in form is showing there is nothing to read yet.
    if (MODE === 'login' && /^\/(login|logout|magic-link)/.test(location.pathname)) return setTimeout(attempt, 2500);
    tries++;
    try {
      done(await read());
    } catch (e) {
      if (MODE === 'poll' && tries >= 6) {
        return done({ ok: false, error: e.status === 401 || e.status === 403 ? 'not-logged-in' : String(e.message || e) });
      }
      setTimeout(attempt, 3000);
    }
  }

  // Sign-in links sent by email open in the default browser, which has a different cookie store;
  // this bar lets the person paste such a link so it opens here instead.
  function addLinkBar() {
    if (MODE !== 'login' || document.getElementById('didebaan-bar')) return;
    var bar = document.createElement('div');
    bar.id = 'didebaan-bar';
    bar.dir = 'rtl';
    var s = bar.style;
    s.position = 'fixed';
    s.left = '0';
    s.right = '0';
    s.bottom = '0';
    s.zIndex = '2147483647';
    s.display = 'flex';
    s.gap = '8px';
    s.alignItems = 'center';
    s.padding = '8px 10px';
    s.background = '#17181c';
    s.color = '#ececea';
    s.font = '12px -apple-system, system-ui, sans-serif';
    s.borderTop = '1px solid #33353c';
    var label = document.createElement('span');
    label.textContent = 'لینک ورودی که به ایمیلت آمد را این‌جا بچسبان:';
    var input = document.createElement('input');
    input.dir = 'ltr';
    input.placeholder = 'https://claude.ai/…';
    input.style.flex = '1';
    input.style.minWidth = '0';
    input.style.padding = '5px 8px';
    input.style.borderRadius = '7px';
    input.style.border = '1px solid #44464e';
    input.style.background = '#24262b';
    input.style.color = 'inherit';
    input.style.font = 'inherit';
    var go = document.createElement('button');
    go.textContent = 'باز کن';
    go.style.padding = '5px 12px';
    go.style.borderRadius = '7px';
    go.style.border = '0';
    go.style.background = '#ececea';
    go.style.color = '#17181c';
    go.style.font = 'inherit';
    go.style.cursor = 'pointer';
    var open = function () {
      try {
        var url = new URL(input.value.trim());
        if (url.protocol === 'https:' && url.hostname === 'claude.ai') location.href = url.href;
        else input.style.borderColor = '#f59a90';
      } catch (e) {
        input.style.borderColor = '#f59a90';
      }
    };
    go.addEventListener('click', open);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') open();
    });
    bar.appendChild(label);
    bar.appendChild(input);
    bar.appendChild(go);
    document.documentElement.appendChild(bar);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addLinkBar);
  else addLinkBar();

  attempt();
})();
