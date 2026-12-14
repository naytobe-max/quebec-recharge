"""Tests de bout en bout : bureau, iPhone, Android ; erreurs console, CSP, XSS, hors ligne."""
import sys, json
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/"
OUT = sys.argv[2] if len(sys.argv) > 2 else "/tmp/shots"
import os; os.makedirs(OUT, exist_ok=True)
problems = []

def watch(page, tag):
    page.on("console", lambda m: m.type in ("error", "warning") and "tile.openstreetmap" not in m.text and "ERR_" not in m.text and "504" not in m.text and problems.append(f"[{tag}] console {m.type}: {m.text}"))
    page.on("pageerror", lambda e: problems.append(f"[{tag}] pageerror: {e}"))
    page.on("dialog", lambda d: (problems.append(f"[{tag}] XSS DIALOG: {d.message}"), d.dismiss()))

with sync_playwright() as p:
    b = p.chromium.launch()
    # Bureau
    ctx = b.new_context(viewport={"width": 1440, "height": 900}, locale="fr-CA", geolocation={"latitude": 45.742, "longitude": -73.45}, permissions=["geolocation"])
    pg = ctx.new_page(); watch(pg, "desktop")
    pg.goto(BASE + "#/explorer"); pg.wait_for_selector(".item", timeout=15000)
    print("statut:", pg.text_content("#dataStatusText"), "| liste:", pg.text_content("#count"))
    pg.screenshot(path=f"{OUT}/1-desktop-explorer.png")
    # recherche de la station piégée + fiche
    pg.fill("#q", "parc test"); pg.wait_for_timeout(500)
    print("recherche 'parc test':", pg.text_content("#count"))
    pg.click("#list .item button"); pg.wait_for_selector("#detail:not([hidden])")
    print("titre fiche (doit afficher le texte brut):", pg.text_content("#dTitle"))
    assert pg.locator("#detail img").count() == 0, "balise img injectée !"
    pg.screenshot(path=f"{OUT}/2-desktop-xss-detail.png")
    pg.fill("#q", ""); pg.wait_for_timeout(400)
    # fiche station rapide (grille dynamique) via lien partagé
    data = json.load(open(os.path.join(os.path.dirname(__file__), "..", "public", "data", "stations.json")))
    fast = next(s for s in data["stations"] if any(pt[2] == "d" for pt in s[13]))
    pg.goto(BASE + "#/station/" + fast[0]); pg.wait_for_timeout(1200)
    print("lien partagé ->", pg.text_content("#dTitle"), "|", pg.text_content(".price-box .big"), "|", (pg.text_content(".est-box") or "").strip())
    pg.screenshot(path=f"{OUT}/3-desktop-fast-detail.png")
    pg.click("text=Calculer le coût"); pg.wait_for_timeout(500)
    print("calc depuis borne rapide:", pg.text_content("#rCost"), pg.text_content("#rTime"), "| mode", pg.input_value("#cMode"))
    pg.screenshot(path=f"{OUT}/4-desktop-calc.png")
    # calcul manuel avec virgule
    pg.select_option("#cMode", "k"); pg.fill("#cRate", "0,50"); pg.fill("#cPow", "7,2"); pg.wait_for_timeout(300)
    print("calc 0,50 $/kWh @7,2 kW 20→80 %:", pg.text_content("#rCost"), pg.text_content("#rEnergy"), pg.text_content("#rTime"), "maison:", pg.text_content("#rHome"))
    pg.fill("#cCap", "abc"); pg.wait_for_timeout(300)
    print("saisie invalide ->", pg.text_content("#rCost"), "| aria-invalid:", pg.get_attribute("#cCap", "aria-invalid"))
    pg.fill("#cCap", "85"); pg.wait_for_timeout(200)
    # thème sombre
    pg.click("#themeBtn"); pg.click("#themeBtn"); pg.goto(BASE + "#/sources"); pg.wait_for_timeout(500)
    print("thème:", pg.evaluate("document.documentElement.dataset.theme"), "| h1 visibles:", pg.evaluate("[...document.querySelectorAll('h1')].filter(h=>h.offsetParent).length"))
    pg.screenshot(path=f"{OUT}/5-desktop-sources-dark.png")
    pg.click("#themeBtn")
    # hors ligne
    sw = pg.evaluate("navigator.serviceWorker.ready.then(r=>!!r.active)")
    pg.wait_for_timeout(800)
    ctx.set_offline(True); pg.goto(BASE + "#/explorer"); pg.wait_for_selector(".item", timeout=10000)
    print("SW actif:", sw, "| hors ligne ->", pg.text_content("#count"), "| bannière visible:", pg.is_visible("#offlineBanner"))
    ctx.set_offline(False); ctx.close()

    # Téléphones
    for name, dev in [("iphone", p.devices["iPhone 14"]), ("android", p.devices["Pixel 7"])]:
        dev = {k: v for k, v in dev.items() if k != "default_browser_type"}
        c = b.new_context(**dev, locale="fr-CA"); pg = c.new_page(); watch(pg, name)
        pg.goto(BASE + "#/explorer"); pg.wait_for_selector("#map .mk, #map .cl", timeout=15000); pg.wait_for_timeout(600)
        pg.screenshot(path=f"{OUT}/6-{name}-carte.png")
        pg.click(".mobile-switch button[data-pane=list]"); pg.wait_for_timeout(300)
        pg.screenshot(path=f"{OUT}/7-{name}-liste.png")
        pg.click("#list .item button >> nth=0"); pg.wait_for_selector("#detail:not([hidden])"); pg.wait_for_timeout(500)
        pg.screenshot(path=f"{OUT}/8-{name}-fiche.png")
        pg.click(".d-close"); pg.click(".bottom-nav a[data-view=calculateur]"); pg.wait_for_timeout(300)
        pg.screenshot(path=f"{OUT}/9-{name}-calcul.png", full_page=True)
        over = pg.evaluate("document.documentElement.scrollWidth > window.innerWidth")
        print(f"{name}: débordement horizontal = {over}, bouton installer visible = {pg.is_visible('#installBtn')}")
        if name == "iphone":
            pg.click("#installBtn"); pg.wait_for_timeout(300); print("iphone: dialogue d'installation ouvert =", pg.is_visible("#iosDialog"))
            pg.screenshot(path=f"{OUT}/10-iphone-installer.png")
        c.close()
    b.close()

print("\nPROBLÈMES:" if problems else "\nAucune erreur console, aucune violation CSP, aucun XSS.")
for x in problems: print(" -", x)
