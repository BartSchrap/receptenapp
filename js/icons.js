// Iconen als eigen tekening. Tekens als 🗑, 🖼, ⏱ en ⏭ zijn standaard "tekst" en worden
// niet in elke browser als plaatje getoond; gebruik daarvoor dus altijd een icoon uit dit bestand.
// Opmaak zit in de svg zelf, zodat een icoon ook klopt met een oudere stylesheet uit de cache.

export const TRASH_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';

// Twee mensen in één effen kleur (petrol, net als de accentknoppen), voor delen met een kring.
export const shareIcon = (size, style = '') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" style="color:var(--accent2);${style}" aria-hidden="true"><circle cx="8.5" cy="8" r="3.7"/><path d="M1.5 19.5v-1.7c0-3 3.1-4.6 7-4.6s7 1.6 7 4.6v1.7z"/><path d="M14 4.7a3.7 3.7 0 1 1 0 6.6 5.6 5.6 0 0 0 0-6.6z"/><path d="M15.4 13.2c4 0 7.1 1.6 7.1 4.6v1.7h-5.2v-1.7c0-1.9-.7-3.4-1.9-4.6z"/></svg>`;

// Foto of schermfoto. Schaalt mee met de lettergrootte.
export const PICTURE_ICON = '<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="color:var(--accent2);vertical-align:-.25em;flex:none" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M3.5 17.5l5-4.5 3.5 3 4-4.5 4.8 5"/></svg>';

// Stopwatch, voor tijden en timers.
export const TIMER_ICON = '<svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-.13em;flex:none" aria-hidden="true"><circle cx="12" cy="14" r="8"/><path d="M12 14V9.5M9.5 2.5h5M12 2.5V6M18.5 6.5l1.2 1.2"/></svg>';

// Overgeslagen bij het importeren van meerdere bestanden.
export const SKIP_ICON = '<svg width="1em" height="1em" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:-.13em" aria-hidden="true"><path d="M4 5l11 7-11 7zM17 5h3v14h-3z"/></svg>';
