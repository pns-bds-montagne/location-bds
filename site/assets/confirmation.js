/* Confirmation d'une réservation, retour du paiement HelloAsso compris */
(function () {
  'use strict';
  var B = window.BDS, $ = B.$, esc = B.esc;
  var root = $('[data-content]');
  var last = B.store.get('bds.last', null, sessionStorage);
  var numero = String(B.param('resa') || (last && last.numero) || '').trim().toUpperCase();
  var payParam = B.param('paiement');                       // annule | erreur
  var haCode = B.param('code');                              // ajouté par HelloAsso au retour (succeeded…)
  var fresh = !!(last && last.numero === numero && last.fresh);
  var settings = null;

  function art() { return '<div class="band">' + ((window.BDS_ART && window.BDS_ART.band) || '') + '</div>'; }

  function shell(badge, title, lead) {
    return art() + '<div class="check-badge ' + (badge.cls || '') + '">' + B.icon(badge.icon, badge.cls ? 34 : 37, { sw: 2.4 }) + '</div>' +
      '<h1>' + esc(title) + '</h1>' + (lead ? '<p class="conf-lead">' + lead + '</p>' : '');
  }

  function renderLogin() {
    root.innerHTML = shell({ icon: 'lock', cls: 'wait' }, 'Ta réservation ' + numero, 'Connecte-toi avec ton adresse étudiante pour la voir.') +
      '<div class="card card-lift" style="margin:32px auto 0;max-width:560px;text-align:left"><div data-login></div></div>';
    B.mountLogin($('[data-login]', root), { onLogin: start });
  }

  function renderError(e) {
    root.innerHTML = shell({ icon: 'alert', cls: 'warn' }, 'Réservation introuvable', esc(e.message)) +
      '<div class="conf-actions"><a class="btn btn-dark btn-lg" href="mes-reservations.html">Voir mes réservations</a>' +
      '<a class="btn btn-light btn-lg" href="index.html">Retour au catalogue</a></div>';
  }

  function render(r, pay) {
    var s = B.session.get();
    var first = String(r.name || '').trim().split(/\s+/)[0];
    var title = fresh ? 'C’est réservé' + (first ? ', ' + first : '') + ' !' : 'Réservation ' + r.numero;
    var lead = fresh ? 'Un mail de confirmation vient de partir à <strong>' + esc(s ? s.email : 'ton adresse étudiante') + '</strong>. Tu y retrouves tous les détails. Pas dans ta boîte de réception ? Regarde dans tes spams.' :
      'Toutes les infos de ta réservation, à retrouver aussi dans le mail de confirmation.';
    if (haCode === 'succeeded' && r.paid) {
      title = 'C’est payé' + (first ? ', ' + first : '') + ' !';
      lead = 'Paiement reçu, merci. Il ne te reste qu’à passer au local récupérer ton matériel.';
    }
    var badge = r.status === 'Annulée' ? { icon: 'x', cls: 'wait' } : { icon: 'check' };
    if (r.status === 'Annulée') { title = 'Réservation annulée'; lead = 'Cette réservation a été annulée. Écris au BDS si c’est une erreur.'; }
    var notice = '';
    if (pay === 'checking') {
      notice = '<div class="notice" style="margin-top:24px;text-align:left">' + B.icon('clock', 18) + '<span>On vérifie ton paiement auprès de HelloAsso…</span></div>';
    } else if (!r.paid && r.total > 0 && r.status !== 'Annulée' && settings && settings.onlinePayment && (pay === 'failed' || r.payment === 'HelloAsso')) {
      var msg = payParam === 'erreur' ? 'Le paiement n’a pas abouti.' : payParam === 'annule' ? 'Le paiement a été interrompu.' :
        pay === 'failed' ? 'On n’a pas encore reçu ton paiement.' : 'Ta réservation est confirmée, il reste à la payer.';
      notice = '<div class="notice notice-warn pay-retry">' + B.icon('alert', 18) + '<span style="flex:1"><strong>' + esc(msg) + '</strong> Ta réservation reste confirmée : tu peux payer en ligne maintenant, ou au local au moment du retrait.</span></div>' +
        '<div style="margin-top:12px;text-align:left"><button type="button" class="btn btn-dark" data-pay>' + B.icon('card', 16) + 'Payer ' + r.total + ' € en ligne</button></div>';
    } else if (last && last.numero === r.numero && last.paymentError && !r.paid && r.total > 0) {
      notice = '<div class="notice pay-retry">' + B.icon('info', 18) + '<span>' + esc(last.paymentError) + '</span></div>';
    }
    if (r.pickupByAppointment && r.status !== 'Annulée' && r.status !== 'Rendue') {
      var link = settings && settings.community;
      notice += '<div class="notice rdv-notice">' + B.icon('info', 18) + '<span><strong>Retrait sur rendez-vous :</strong> un membre du pôle ' +
        't’écrit sur WhatsApp pour fixer le moment.' + (link ? ' Pas encore dans la communauté WhatsApp du BDS ? <a href="' + esc(link) +
        '" target="_blank" rel="noopener">Rejoins-la</a>.' : '') + '</span></div>';
    }
    root.innerHTML = shell(badge, title, lead) + notice +
      '<div style="margin-top:36px">' + B.resaCard(r, { blockBtn: window.matchMedia('(max-width: 760px)').matches }) + '</div>' +
      '<div class="conf-actions"><a class="btn btn-dark btn-lg" href="mes-reservations.html">Voir mes réservations</a>' +
      '<a class="btn btn-light btn-lg" href="index.html">Retour au catalogue</a></div>';
    if (fresh && last) { last.fresh = false; B.store.set('bds.last', last, sessionStorage); }
    root.onclick = function (e) {
      var t = e.target.closest('button');
      if (!t) return;
      if (t.hasAttribute('data-ics')) B.downloadIcs(r);
      if (t.hasAttribute('data-pay')) {
        B.busy(t, true);
        B.api('payment.start', { numero: r.numero }).then(function (d) { location.href = d.payment.redirectUrl; })
          .catch(function (err) { B.busy(t, false); B.toast(err.message, 'error', 6000); });
      }
    };
  }

  function checkPayment(r, tries) {
    return B.api('payment.check', { numero: r.numero }).then(function (d) {
      if (d.paid) { r.paid = true; return render(r); }
      if (haCode === 'succeeded' && tries > 0) {
        render(r, 'checking');
        return new Promise(function (ok) { setTimeout(ok, 2500); }).then(function () { return checkPayment(r, tries - 1); });
      }
      render(r, payParam || haCode ? 'failed' : null);
    }).catch(function () { render(r); });
  }

  function start() {
    if (!numero) return renderError({ message: 'Il manque le numéro de réservation dans l’adresse de la page.' });
    if (!B.session.get()) return renderLogin();
    Promise.all([B.settings().catch(function () { return null; }), B.api('reservation.get', { numero: numero })]).then(function (res) {
      settings = res[0];
      var r = res[1].reservation;
      var mayBePaidOnline = !r.paid && r.total > 0 && settings && settings.onlinePayment && (r.payment === 'HelloAsso' || haCode || payParam);
      if (mayBePaidOnline) {
        if (haCode === 'succeeded') render(r, 'checking');
        return checkPayment(r, 4);
      }
      render(r);
    }).catch(function (e) {
      if (e.code === 'session') return renderLogin();
      renderError(e);
    });
  }

  start();
})();
