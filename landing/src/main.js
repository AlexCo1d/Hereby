/* ============================================================
   CONFIG — the only things you normally need to edit.
   ============================================================ */
var CONFIG = {
  APP_URL: "https://herebyhub.com",  // ← app 正式地址（apex；landing 自己住 landing.herebyhub.com）
  START_KARMA: 10                    // ← 新用户初始 karma，必须和 app 内保持一致
                                     //    (App: migration 0031 `users.karma default 10`)
};

(function () {
  "use strict";

  /* ---- templated values + CTA destination ---- */
  document.querySelectorAll("[data-karma]").forEach(function (n) { n.textContent = CONFIG.START_KARMA; });
  document.querySelectorAll("[data-app-link]").forEach(function (a) {
    a.setAttribute("href", CONFIG.APP_URL);
  });
  document.getElementById("yr").textContent = new Date().getFullYear();

  /* ---- scroll reveal ---- */
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    });
  }, { rootMargin: "0px 0px -10% 0px", threshold: 0.1 });
  document.querySelectorAll(".rv").forEach(function (n) { io.observe(n); });

  /* ---- hero: scroll-driven scale + copy fade (Apple-style) ---- */
  var hero = document.querySelector(".hero"),
      media = document.getElementById("heroMedia"),
      copy = document.getElementById("heroCopy"),
      nav = document.getElementById("nav"),
      ticking = false;

  function onScroll() {
    var y = window.scrollY || window.pageYOffset;
    var h = hero.offsetHeight - window.innerHeight;
    var p = Math.min(1, Math.max(0, y / (h || 1)));

    // video pulls back into a rounded card as you scroll
    media.style.transform = "scale(" + (1 - p * 0.14).toFixed(4) + ")";
    media.style.borderRadius = (p * 40).toFixed(1) + "px";

    // headline lifts and fades out
    copy.style.transform = "translateY(" + (-p * 90).toFixed(1) + "px)";
    copy.style.opacity = String(Math.max(0, 1 - p * 1.7));

    nav.classList.toggle("hidden", y < window.innerHeight * 0.55);
    ticking = false;
  }
  window.addEventListener("scroll", function () {
    if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
  }, { passive: true });
  window.addEventListener("resize", onScroll);
  onScroll();

  /* ---- radar card auto-highlight ---- */
  var cards = Array.prototype.slice.call(document.querySelectorAll("#cards .card")), ci = 0;
  setInterval(function () {
    cards.forEach(function (c) { c.classList.remove("hot"); });
    ci = (ci + 1) % cards.length;
    cards[ci].classList.add("hot");
  }, 3200);

})();
