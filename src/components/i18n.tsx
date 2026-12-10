"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type Lang = "en" | "fr";

const fr: Record<string, string> = {
  "Sign in": "Se connecter",
  "Sign out": "Se déconnecter",
  "Workplace code": "Code du lieu de travail",
  "Employee number": "Numéro d'employé",
  "Password": "Mot de passe",
  "First time here?": "Première visite?",
  "Set up your account": "Configurer votre compte",
  "Activation code": "Code d'activation",
  "New password (8 characters or more)": "Nouveau mot de passe (8 caractères ou plus)",
  "Your administrator gives you this code.": "Votre administrateur vous remet ce code.",
  "Back to sign in": "Retour à la connexion",
  "Home": "Accueil",
  "Lines": "Lignes",
  "Favourites": "Favoris",
  "Order": "Ordre",
  "Now": "Maintenant",
  "Seniority": "Ancienneté",
  "Live": "En direct",
  "Setup": "Configuration",
  "People": "Personnes",
  "Record": "Registre",
  "It's your turn to pick": "C'est votre tour de choisir",
  "left in your slot": "restant dans votre créneau",
  "See open lines": "Voir les lignes ouvertes",
  "Missed it? You can still pick later from what's left.": "Vous l'avez manqué? Vous pourrez encore choisir parmi ce qui reste.",
  "Your slot": "Votre créneau",
  "people before you": "personnes avant vous",
  "Your slot has passed. You can still pick from what's left.": "Votre créneau est passé. Vous pouvez encore choisir parmi ce qui reste.",
  "Pick a line now": "Choisir une ligne maintenant",
  "You have line": "Vous avez la ligne",
  "Bidding now": "En train de choisir",
  "Up next": "Ensuite",
  "Open lines": "Lignes ouvertes",
  "Taken": "Prises",
  "Open": "Ouvertes",
  "All": "Toutes",
  "Search line, time or area": "Chercher une ligne, une heure ou un secteur",
  "Only lines I qualify for": "Seulement les lignes pour lesquelles je suis qualifié(e)",
  "Pick": "Choisir",
  "Pick this line?": "Choisir cette ligne?",
  "This is final. Only an administrator can change it.": "C'est définitif. Seul un administrateur peut le changer.",
  "Yes, pick it": "Oui, la choisir",
  "Cancel": "Annuler",
  "You picked line": "Vous avez choisi la ligne",
  "Off": "Congé",
  "Show more": "Afficher plus",
  "No lines match.": "Aucune ligne ne correspond.",
  "Your ranked list": "Votre liste en ordre",
  "If you miss your turn, the system gives you the highest line on this list that is still open when the bid closes.": "Si vous manquez votre tour, le système vous donne la ligne la plus haute de cette liste encore ouverte à la fermeture.",
  "Tap the star on a line to add it.": "Touchez l'étoile d'une ligne pour l'ajouter.",
  "Saved": "Enregistré",
  "Move up": "Monter",
  "Move down": "Descendre",
  "Remove": "Retirer",
  "Picking for": "Choisir pour",
  "Me": "Moi",
  "Search name": "Chercher un nom",
  "Done": "Terminé",
  "Waiting": "En attente",
  "Missed": "Manqué",
  "Choosing": "Choisit",
  "Paused": "En pause",
  "Bidding is paused": "Le choix est en pause",
  "The clock is stopped. Your time is kept.": "L'horloge est arrêtée. Votre temps est conservé.",
  "Bidding has not started": "Le choix n'a pas commencé",
  "Bidding is closed": "Le choix est terminé",
  "First slot": "Premier créneau",
  "Not on this list": "Pas sur cette liste",
  "picked": "choisie",
  "late": "en retard",
  "proxy": "par procuration",
  "auto": "automatique",
  "admin": "par l'admin",
  "My bids": "Mes choix",
  "No bids yet.": "Aucun choix pour l'instant.",
  "Loading…": "Chargement…",
  "Taken by": "Prise par",
  "You": "Vous",
  "Qualification": "Qualification",
  "hrs": "h",
  "Line": "Ligne",
  "Rank": "Rang",
  "lines open of": "lignes ouvertes sur",
  "Last updated": "Mis à jour",
  "Who is bidding": "Qui choisit",
  "Public view": "Vue publique",
  "No sign-in needed. Updates live.": "Aucune connexion requise. Mise à jour en direct.",
  "Can't take": "Non admissible",
  "Offline. Retrying…": "Hors ligne. Nouvelle tentative…",
};

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (s: string) => string }>({
  lang: "en",
  setLang: () => {},
  t: (s) => s,
});

export function LangProvider({ children, initial }: { children: ReactNode; initial?: Lang }) {
  const [lang, setLangState] = useState<Lang>(initial ?? "en");
  useEffect(() => {
    const saved = localStorage.getItem("sb_lang");
    // The saved choice lives in the browser, so it can only be read after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved === "en" || saved === "fr") setLangState(saved);
    else if (!initial && navigator.language.toLowerCase().startsWith("fr")) setLangState("fr");
  }, [initial]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    localStorage.setItem("sb_lang", l);
    fetch("/api/auth/me", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ lang: l }) }).catch(() => {});
  }, []);
  const t = useCallback((s: string) => (lang === "fr" ? fr[s] ?? s : s), [lang]);
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}

export function useT() {
  return useContext(Ctx);
}

export function LangButton() {
  const { lang, setLang } = useT();
  return (
    <button
      type="button"
      className="iconbtn small"
      aria-label={lang === "en" ? "Passer au français" : "Switch to English"}
      onClick={() => setLang(lang === "en" ? "fr" : "en")}
    >
      {lang === "en" ? "FR" : "EN"}
    </button>
  );
}

export function locale(lang: Lang) {
  return lang === "fr" ? "fr-CA" : "en-CA";
}
