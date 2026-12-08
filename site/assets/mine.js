/* Mes réservations */
(function () {
  'use strict';
  var B = window.BDS, D = B.date, $ = B.$, esc = B.esc;
  var root = $('[data-content]');
  var lead = $('[data-lead]');
  var settings = null;
  var list = [];
  var confirming = null; // numéro de la réservation dont on demande la confirmation d'annulation

  /** Annulation par l'étudiant : tant que le matériel n'est pas sorti, et pas une réservation déjà payée (un admin rembourse). */
  function canCancel(r) { return r.status === 'Confirmée' && !(r.paid && r.total > 0); }

  function renderLogin() {
    lead.textContent = 'Connecte-toi avec ton adresse étudiante pour retrouver tes locations.';
    root.innerHTML = '<div class="card card-lift login-card" style="margin-top:32px">' +
      '<div class="step-head"><span class="step-num" style="background:var(--acc);color:var(--ink)">' + B.icon('mail', 16) + '</span><div class="step-titles">' +
      '<h2>Connexion par code</h2><p>Pas de mot de passe : on t’envoie un code à 6 chiffres.</p></div></div><div class="step-body" data-login></div></div>';
    B.mountLogin($('[data-login]', root), { onLogin: load });
  }

  function foot(r) {
    var actions = '';
    var asking = confirming === r.numero;
    if (canCancel(r)) {
      actions += asking
        ? '<button type="button" class="btn btn-light btn-sm" data-keep>Garder</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-cancel-confirm="' + esc(r.numero) + '">Confirmer l’annulation</button>'
        : '<button type="button" class="link-btn cancel-link" data-cancel="' + esc(r.numero) + '">Annuler la réservation</button>';
    }
    if (!asking && !r.paid && r.total > 0 && r.status === 'Confirmée' && settings && settings.onlinePayment) {
      actions += '<button type="button" class="btn btn-dark btn-sm" data-pay="' + esc(r.numero) + '">' + B.icon('card', 15) + 'Payer en ligne</button>';
    }
    return '<div class="resa-foot"><span class="total">Total <strong>' + r.total + ' €</strong> · ' + esc(D.days(r.days || 0)) + '</span>' +
      (actions ? '<span class="row-actions">' + actions + '</span>' : '') + '</div>' +
      (asking ? '<p class="hint cancel-hint" role="status">Tu confirmes ? Le matériel sera libéré pour d’autres étudiants, et tu recevras un mail.</p>' : '');
  }

  function render() {
    var s = B.session.get();
    lead.innerHTML = 'Connecté avec <strong>' + esc(s.email) + '</strong> · <button type="button" class="link-btn" data-logout>Se déconnecter</button>';
    if (!list.length) {
      root.innerHTML = '<div class="empty" style="margin-top:32px">' + B.icon('calendar', 28) + '<h3>Pas encore de réservation</h3><p>Choisis tes dates et ton matériel dans le catalogue.</p>' +
        '<a class="btn btn-dark btn-lg" href="index.html#materiel">Voir le matériel</a></div>';
      return;
    }
    var now = D.today();
    var upcoming = list.filter(function (r) { return r.status === 'Confirmée' || r.status === 'Sortie'; })
      .sort(function (a, b) { return a.pickup < b.pickup ? -1 : 1; });
    var past = list.filter(function (r) { return upcoming.indexOf(r) < 0; });
    var card = function (r, active) {
      var late = r.status === 'Sortie' && D.parse(r.due) < now;
      var sub = r.label + (late ? ' · à rendre au plus vite' : '');
      return '<li>' + B.resaCard(r, { sub: sub, foot: foot(r), blockBtn: false }).replace('class="resa-card"', 'class="resa-card' + (active ? ' upcoming' : '') + '"') + '</li>';
    };
    var contact = settings && settings.contactEmail ? 'écris à <a href="mailto:' + esc(settings.contactEmail) + '">' + esc(settings.contactEmail) + '</a>' : 'écris au BDS';
    root.innerHTML =
      (upcoming.length ? '<h2 class="section-head" style="margin-top:36px;font-size:18px;font-weight:600">À venir et en cours</h2><ul class="mine-list" style="margin-top:14px">' +
        upcoming.map(function (r) { return card(r, true); }).join('') + '</ul>' : '') +
      (past.length ? '<h2 style="margin-top:40px;font-size:18px;font-weight:600">Passées</h2><ul class="mine-list" style="margin-top:14px">' +
        past.map(function (r) { return card(r, false); }).join('') + '</ul>' : '') +
      '<p class="notice" style="margin-top:28px">' + B.icon('info', 18) + '<span>Tu peux annuler une réservation toi-même tant que le matériel n’est pas sorti. ' +
      'Pour la modifier, ou si elle est déjà payée en ligne, ' + contact + ' : un admin s’en occupe.</span></p>';
  }

  function load() {
    if (!B.session.get()) return renderLogin();
    root.innerHTML = '<p class="muted" style="margin-top:32px">Chargement de tes réservations…</p>';
    Promise.all([B.settings().catch(function () { return null; }), B.api('reservation.mine')]).then(function (res) {
      settings = res[0];
      list = res[1].reservations;
      render();
    }).catch(function (e) {
      if (e.code === 'session') return renderLogin();
      root.innerHTML = '<div class="empty" style="margin-top:32px">' + B.icon('alert', 26) + '<h3>Impossible de charger tes réservations</h3><p>' + esc(e.message) +
        '</p><button type="button" class="btn btn-dark" data-retry>Réessayer</button></div>';
    });
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-logout')) { B.session.clear(); load(); }
    else if (t.hasAttribute('data-retry')) load();
    else if (t.hasAttribute('data-cancel')) {
      confirming = t.getAttribute('data-cancel');
      render();
      var keep = $('[data-keep]', root);
      if (keep) keep.focus();
    } else if (t.hasAttribute('data-keep')) {
      var num = confirming;
      confirming = null;
      render();
      var back = $('[data-cancel="' + num + '"]', root);
      if (back) back.focus();
    } else if (t.hasAttribute('data-cancel-confirm')) {
      var numero = t.getAttribute('data-cancel-confirm');
      B.busy(t, true);
      B.api('reservation.cancel', { numero: numero }).then(function (d) {
        list = list.map(function (r) { return r.numero === numero ? d.reservation : r; });
        confirming = null;
        render();
        B.toast('Réservation ' + numero + ' annulée. Un mail de confirmation arrive.');
      }).catch(function (err) {
        B.busy(t, false);
        if (err.code === 'session') return renderLogin();
        confirming = null;
        render();
        B.toast(err.message, 'error', 6000);
      });
    }
    else if (t.hasAttribute('data-ics')) {
      var r = list.filter(function (x) { return x.numero === t.getAttribute('data-ics'); })[0];
      if (r) B.downloadIcs(r);
    } else if (t.hasAttribute('data-pay')) {
      B.busy(t, true);
      B.api('payment.start', { numero: t.getAttribute('data-pay') }).then(function (d) { location.href = d.payment.redirectUrl; })
        .catch(function (err) { B.busy(t, false); B.toast(err.message, 'error', 6000); });
    }
  });

  load();
})();
