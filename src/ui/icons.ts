import type { FlagStatus, SportRole } from '../types/game';

/**
 * Libreria vettoriale custom di BloodOrbit (`src/ui/icons.ts`).
 * Contiene illustrazioni SVG multi-tracciato su misura:
 * - 6 Emblemi Araldici Cyber-Fantasy per le classi/ruoli
 * - 10 Icone Abilità Uniche (una silhouette specifica per ciascun atleta del roster)
 * - Icone Azioni Core, Stato Bandiera, Quota h, Scudo Armatura e Dado Schivata
 * - Elementi grafici HUD (Mirino Orbitale del logo, Corner Brackets luminosi)
 */

export type CoreActionIconId =
  | 'MOVE'
  | 'BLOCK'
  | 'PASS'
  | 'ABILITY'
  | 'STANDUP'
  | 'FINISH'
  | 'SPRINT'
  | 'CANCEL'
  | 'FLAG'
  | 'FLAG_BASE'
  | 'FLAG_CARRIED'
  | 'FLAG_DROPPED'
  | 'ELEVATION'
  | 'SHIELD_ARM'
  | 'DODGE_DIE'
  | 'HOME'
  | 'GRID'
  | 'CAMERA'
  | 'RESTART'
  | 'ARROW_RIGHT'
  | 'INFO'
  | 'CHECK'
  | 'CLOSE'
  | 'PASSIVE'
  | 'ORBIT'
  | 'DRAG'
  | 'BOOK'
  | 'CONTROLS'
  | 'BOLT_FALL'
  | 'WARP'
  | 'JUMP'
  | 'PLASMA'
  | 'KO'
  | 'KD'
  | 'AUDIO_ON'
  | 'AUDIO_OFF'
  | 'AUTO_CAM'
  | 'LOCK'
  | 'LOG'
  | 'CHEVRON_DOWN'
  | 'CHEVRON_UP';

function svgWrap(size: number, body: string, className = '', viewBox = '0 0 24 24'): string {
  const cls = className ? ` class="${className}"` : '';
  return `<svg${cls} width="${size}" height="${size}" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/**
 * 6 Emblemi Araldici Cyber-Fantasy multi-tracciato per le 6 classi/ruoli.
 * Ideali sia in piccolo (badge) che in grande (filigrana collectible card).
 */
export function getRoleEmblemSvg(role: SportRole, size = 18, className = ''): string {
  switch (role) {
    case 'ENFORCER':
      // Scudo ariete esagonale con corna/incudine d'urto e piastra centrale
      return svgWrap(
        size,
        `
          <path d="M12 2L20.5 5.6V12.2C20.5 16.9 16.9 20.4 12 22C7.1 20.4 3.5 16.9 3.5 12.2V5.6L12 2Z" fill="currentColor" fill-opacity="0.14"/>
          <path d="M12 4.6L18 7.1V12C18 15.3 15.5 17.8 12 19.1C8.5 17.8 6 15.3 6 12V7.1L12 4.6Z" stroke-opacity="0.6" stroke-width="1.2"/>
          <path d="M7.5 10.5L12 8L16.5 10.5L15 14L12 12.4L9 14L7.5 10.5Z" fill="currentColor" fill-opacity="0.35"/>
          <path d="M12 5.5V8M9 15.5L12 14L15 15.5"/>
          <circle cx="12" cy="11.2" r="1.2" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'STRIKER':
      // Lama-ala aerodinamica doppia con nucleo fulmine cinetico
      return svgWrap(
        size,
        `
          <path d="M14.5 2L5 12.8H11.2L9.5 22L19 11.2H12.8L14.5 2Z" fill="currentColor" fill-opacity="0.22"/>
          <path d="M3.5 8.5L9.5 6.5M20.5 15.5L14.5 17.5" stroke-opacity="0.7" stroke-width="1.4"/>
          <path d="M2 12L6.5 10.5M22 12L17.5 13.5" stroke-opacity="0.45" stroke-width="1.2"/>
          <path d="M12.2 8.2L9.8 12.8H12.4L11.6 15.8" stroke-width="1.3" stroke-opacity="0.9"/>
        `,
        className,
      );

    case 'SUPPORT':
      // Esagono arcano concentrico con nodo neurale tripartito
      return svgWrap(
        size,
        `
          <polygon points="12 2 20.6 7 20.6 17 12 22 3.4 17 3.4 7 12 2" fill="currentColor" fill-opacity="0.12"/>
          <polygon points="12 5.6 17.5 8.8 17.5 15.2 12 18.4 6.5 15.2 6.5 8.8 12 5.6" stroke-opacity="0.55" stroke-width="1.2"/>
          <path d="M12 5.6V9.2M17.5 15.2L14.4 13.4M6.5 15.2L9.6 13.4" stroke-opacity="0.85"/>
          <path d="M12 9.2L14.4 10.6V13.4L12 14.8L9.6 13.4V10.6L12 9.2Z" fill="currentColor" fill-opacity="0.42"/>
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'WARDEN':
      // Bastione corazzato quadrangolare con ancora gravitazionale e piloni laterali
      return svgWrap(
        size,
        `
          <path d="M4.5 4.5H19.5V13.5L12 21L4.5 13.5V4.5Z" fill="currentColor" fill-opacity="0.14"/>
          <path d="M7 2.5H17M4.5 8.5H19.5" stroke-opacity="0.7" stroke-width="1.4"/>
          <path d="M8.5 11.5H15.5V13.8L12 17.2L8.5 13.8V11.5Z" fill="currentColor" fill-opacity="0.34"/>
          <path d="M12 4.5V17.2" stroke-opacity="0.85" stroke-width="1.4"/>
          <path d="M2.5 7.5V12.5M21.5 7.5V12.5" stroke-opacity="0.55" stroke-width="1.4"/>
        `,
        className,
      );

    case 'BLITZER':
      // Ali jet valchiria a freccia con lancia verticale discendente
      return svgWrap(
        size,
        `
          <path d="M12 2L14.6 8.5L22 7.2L16.4 13L18.5 21L12 16.4L5.5 21L7.6 13L2 7.2L9.4 8.5L12 2Z" fill="currentColor" fill-opacity="0.16"/>
          <path d="M12 4V16.4" stroke-width="1.6"/>
          <path d="M5.2 9.4L9.8 11.2M18.8 9.4L14.2 11.2" stroke-opacity="0.7" stroke-width="1.2"/>
          <path d="M12 9.5L14 12.2L12 14.5L10 12.2L12 9.5Z" fill="currentColor" fill-opacity="0.45"/>
        `,
        className,
      );

    case 'QUARTERBACK':
      // Mirino balistico orbitale con orbita ellittica e nucleo playmaker
      return svgWrap(
        size,
        `
          <circle cx="12" cy="12" r="8.2" fill="currentColor" fill-opacity="0.1"/>
          <ellipse cx="12" cy="12" rx="10.2" ry="4.2" transform="rotate(-28 12 12)" stroke-opacity="0.78" stroke-width="1.3"/>
          <path d="M12 2V5.5M12 18.5V22M2 12H5.5M18.5 12H22" stroke-width="1.5"/>
          <polygon points="12 7.5 16.5 12 12 16.5 7.5 12 12 7.5" fill="currentColor" fill-opacity="0.34"/>
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>
        `,
        className,
      );
  }
}

/** Alias retro-compatibile per il nome precedente. */
export const getRoleIconSvg = getRoleEmblemSvg;

/**
 * 10 Icone Abilità Uniche — una silhouette vettoriale dedicata per ciascuna
 * delle 10 Abilità Attive presenti in `ROSTER_POOL`.
 */
export function getAbilityIconSvg(abilityId: string, size = 20, className = ''): string {
  switch (abilityId) {
    case 'hydraulic_slam':
      // Maglio idraulico discendente + doppio anello d'impatto al suolo
      return svgWrap(
        size,
        `
          <rect x="8.5" y="2.5" width="7" height="5.5" rx="1" fill="currentColor" fill-opacity="0.22"/>
          <path d="M12 8V13" stroke-width="2"/>
          <path d="M7.5 11.5L16.5 11.5L15.4 15.5H8.6L7.5 11.5Z" fill="currentColor" fill-opacity="0.4"/>
          <path d="M4 18.5C6.2 16.8 8.8 16.2 12 16.2C15.2 16.2 17.8 16.8 20 18.5"/>
          <path d="M2.5 21C5.4 19.3 8.5 18.8 12 18.8C15.5 18.8 18.6 19.3 21.5 21" stroke-opacity="0.6" stroke-width="1.3"/>
          <path d="M5.5 13L3.5 11M18.5 13L20.5 11" stroke-opacity="0.8"/>
        `,
        className,
      );

    case 'seismic_stomp':
      // Impatto sismico radiale con frattura centrale e onde concentriche
      return svgWrap(
        size,
        `
          <path d="M9.5 3H14.5L13.5 9.5L16 12H8L10.5 9.5L9.5 3Z" fill="currentColor" fill-opacity="0.34"/>
          <path d="M3 16.2C5.2 14.3 8.4 13.5 12 13.5C15.6 13.5 18.8 14.3 21 16.2"/>
          <path d="M1.8 19.5C4.5 17.4 8 16.5 12 16.5C16 16.5 19.5 17.4 22.2 19.5" stroke-opacity="0.65" stroke-width="1.3"/>
          <path d="M12 12L10.5 15.2L13 17L11.6 21" stroke-width="1.5"/>
          <path d="M4.5 10.5L6.5 12M19.5 10.5L17.5 12" stroke-opacity="0.8"/>
        `,
        className,
      );

    case 'blink_skate':
      // Freccia/lama di scatto olografico con doppia scia fantasma
      return svgWrap(
        size,
        `
          <path d="M13 3L21 10L13 17L15 11.5L13 3Z" fill="currentColor" fill-opacity="0.38"/>
          <path d="M7.5 6L13.5 11L7.5 16" stroke-opacity="0.72"/>
          <path d="M3 8.5L7.5 12L3 15.5" stroke-opacity="0.4"/>
          <path d="M4 19.5H19" stroke-opacity="0.6" stroke-width="1.3" stroke-dasharray="2.5 2"/>
        `,
        className,
      );

    case 'mirage_decoy':
      // Doppia silhouette olografica sdoppiata con linee di glitch
      return svgWrap(
        size,
        `
          <circle cx="9.2" cy="7.2" r="2.6" fill="currentColor" fill-opacity="0.35"/>
          <path d="M4.5 19.5V15.5C4.5 13 6.6 11.2 9.2 11.2C11.8 11.2 13.9 13 13.9 15.5V19.5" fill="currentColor" fill-opacity="0.24"/>
          <circle cx="15.2" cy="6.8" r="2.4" stroke-dasharray="2 1.8" stroke-opacity="0.75"/>
          <path d="M14.5 11.4C17.2 11.4 19.5 13.1 19.5 15.6V19.5" stroke-dasharray="2.2 1.8" stroke-opacity="0.75"/>
          <path d="M2.5 13.5H6.5M17 9.8H21.5M16 14.5H20.5" stroke-opacity="0.85" stroke-width="1.3"/>
        `,
        className,
      );

    case 'tectonic_holo_block':
      // Cubo monolito isometrico fluttuante con frecce verticali di elevazione
      return svgWrap(
        size,
        `
          <polygon points="12 5 19.5 9.2 12 13.4 4.5 9.2 12 5" fill="currentColor" fill-opacity="0.34"/>
          <polygon points="4.5 9.2 12 13.4 12 20.6 4.5 16.4 4.5 9.2" fill="currentColor" fill-opacity="0.16"/>
          <polygon points="19.5 9.2 12 13.4 12 20.6 19.5 16.4 19.5 9.2" fill="currentColor" fill-opacity="0.24"/>
          <path d="M12 1.5V4.5M9.5 3.2L12 1.2L14.5 3.2" stroke-width="1.4"/>
          <path d="M12 9.2L15.2 7.5" stroke-opacity="0.55" stroke-width="1.2"/>
        `,
        className,
      );

    case 'gravity_grapple':
      // Artiglio rampino magnetico + cavo in tensione e chevron di trazione
      return svgWrap(
        size,
        `
          <path d="M16.5 3.5L21 4.5L20 9" stroke-width="1.8"/>
          <path d="M13 6.2C14.8 4.2 17.8 3.8 19.8 5.2C21.2 7.2 20.8 10.2 18.8 12" fill="currentColor" fill-opacity="0.2"/>
          <path d="M16.5 7.5L6.5 17.5" stroke-width="1.9"/>
          <path d="M10.5 10.5L9.5 14.5L13.5 13.5" stroke-opacity="0.9"/>
          <rect x="2.5" y="16.5" width="5" height="5" rx="0.8" fill="currentColor" fill-opacity="0.38"/>
        `,
        className,
      );

    case 'sky_dive_tackle':
      // Picchiata aerea valchiria con doppio chevron d'ali e vettore d'impatto
      return svgWrap(
        size,
        `
          <path d="M2.5 5.5L12 10.5L21.5 5.5L17.5 12.2L12 10.5L6.5 12.2L2.5 5.5Z" fill="currentColor" fill-opacity="0.22"/>
          <path d="M12 3.5V19" stroke-width="2"/>
          <path d="M7.8 15L12 20L16.2 15" fill="currentColor" fill-opacity="0.36"/>
          <path d="M4.5 21.2H19.5" stroke-opacity="0.6" stroke-width="1.3"/>
        `,
        className,
      );

    case 'photon_lance':
      // Lancia fotonica diagonale con raggio penetrante e stella di fuoco
      return svgWrap(
        size,
        `
          <path d="M3 21L19.5 4.5" stroke-width="2.1"/>
          <path d="M13 4.5L21.5 2.5L19.5 11L15.8 8.2L13 4.5Z" fill="currentColor" fill-opacity="0.44"/>
          <path d="M6.5 11L13 17.5" stroke-opacity="0.6" stroke-width="1.2"/>
          <path d="M4.5 15L9 19.5" stroke-opacity="0.4" stroke-width="1.2"/>
          <circle cx="12.5" cy="11.5" r="2.2" fill="currentColor" fill-opacity="0.22"/>
        `,
        className,
      );

    case 'mag_cannon_pass':
      // Bobina magnetica + parabola balistica di lancio della bandiera
      return svgWrap(
        size,
        `
          <path d="M2.5 18.5C5.2 9.2 11.4 4.8 20.5 6.2" stroke-width="1.9"/>
          <path d="M17.2 3.2L21.4 6.2L17.8 9.8" fill="currentColor" fill-opacity="0.32"/>
          <path d="M5.5 14.2C6.8 15.8 8.6 17.6 10 19.2" stroke-opacity="0.7" stroke-width="1.4"/>
          <path d="M3.2 16.5C4.5 18 6 19.5 7.2 20.8" stroke-opacity="0.45" stroke-width="1.3"/>
          <circle cx="3.2" cy="18.6" r="1.8" fill="currentColor"/>
          <path d="M10.5 7.2H12.5M14.5 6.4H16" stroke-opacity="0.6" stroke-width="1.2"/>
        `,
        className,
      );

    case 'phase_swap':
      // Due frecce quantiche opposte in rotazione con nucleo di scambio fasico
      return svgWrap(
        size,
        `
          <path d="M4 9.5C5.5 5.4 9.6 3.5 14 4.2C16.2 4.6 18 5.8 19.4 7.5"/>
          <path d="M19.8 3.6L19.6 7.8L15.4 7.6" fill="currentColor" fill-opacity="0.25"/>
          <path d="M20 14.5C18.5 18.6 14.4 20.5 10 19.8C7.8 19.4 6 18.2 4.6 16.5"/>
          <path d="M4.2 20.4L4.4 16.2L8.6 16.4" fill="currentColor" fill-opacity="0.25"/>
          <polygon points="12 8.2 15.8 12 12 15.8 8.2 12 12 8.2" fill="currentColor" fill-opacity="0.4"/>
        `,
        className,
      );

    default:
      return getActionIconSvg('ABILITY', size, className);
  }
}

/**
 * Icone azioni core, stati tattici e controlli HUD.
 */
export function getActionIconSvg(
  action: CoreActionIconId,
  size = 18,
  className = '',
): string {
  switch (action) {
    case 'MOVE':
      return svgWrap(
        size,
        `
          <path d="M4 12H18.5" stroke-width="2"/>
          <path d="M13 6L19.5 12L13 18" fill="currentColor" fill-opacity="0.2"/>
          <path d="M7.5 8.2L11.2 12L7.5 15.8" stroke-opacity="0.55" stroke-width="1.4"/>
        `,
        className,
      );

    case 'BLOCK':
      return svgWrap(
        size,
        `
          <path d="M12 2.6L19.5 6V12.1C19.5 16.6 16.3 19.9 12 21.4C7.7 19.9 4.5 16.6 4.5 12.1V6L12 2.6Z" fill="currentColor" fill-opacity="0.18"/>
          <path d="M8.5 8.8L15.5 15.8M15.5 8.8L8.5 15.8" stroke-width="1.9"/>
        `,
        className,
      );

    case 'PASS':
      return svgWrap(
        size,
        `
          <path d="M3 18.5C6.2 9.5 12 5.2 21 6.2" stroke-width="1.9"/>
          <path d="M16.5 3L21.5 6.2L17.4 10.4" fill="currentColor" fill-opacity="0.28"/>
          <polygon points="3.8 15.8 6.4 18.4 3.8 21 1.2 18.4 3.8 15.8" fill="currentColor" fill-opacity="0.45"/>
        `,
        className,
      );

    case 'ABILITY':
      return svgWrap(
        size,
        `
          <path d="M12 2L14.8 8.8L21.8 12L14.8 15.2L12 22L9.2 15.2L2.2 12L9.2 8.8L12 2Z" fill="currentColor" fill-opacity="0.25"/>
          <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'STANDUP':
      return svgWrap(
        size,
        `
          <path d="M12 17.5V4.5" stroke-width="2"/>
          <path d="M6.5 10L12 4.2L17.5 10" fill="currentColor" fill-opacity="0.2"/>
          <path d="M5 20H19" stroke-width="2"/>
        `,
        className,
      );

    case 'FINISH':
      return svgWrap(
        size,
        `
          <polygon points="12 2.5 21.5 12 12 21.5 2.5 12 12 2.5" fill="currentColor" fill-opacity="0.14"/>
          <path d="M8.2 12.2L11 15L16.2 9.2" stroke-width="2"/>
        `,
        className,
      );

    case 'SPRINT':
      return svgWrap(
        size,
        `
          <path d="M5 6.5L11 12L5 17.5" stroke-opacity="0.45"/>
          <path d="M10.5 5.5L16.8 12L10.5 18.5" stroke-opacity="0.78"/>
          <path d="M15.8 4.5L22 12L15.8 19.5" fill="currentColor" fill-opacity="0.24"/>
        `,
        className,
      );

    case 'CANCEL':
      return svgWrap(
        size,
        `
          <polygon points="7 2.5 17 2.5 21.5 7 21.5 17 17 21.5 7 21.5 2.5 17 2.5 7 7 2.5" fill="currentColor" fill-opacity="0.12"/>
          <path d="M8.5 8.5L15.5 15.5M15.5 8.5L8.5 15.5" stroke-width="1.9"/>
        `,
        className,
      );

    case 'FLAG':
    case 'FLAG_CARRIED':
      // Bandiera energetica spiegata e dinamica
      return svgWrap(
        size,
        `
          <path d="M5 3V21" stroke-width="1.9"/>
          <path d="M5 4.2H18.5L15.5 8.6L19.5 12.8H5V4.2Z" fill="currentColor" fill-opacity="0.42"/>
          <path d="M9.5 7H13.5M8.5 10H14.5" stroke-opacity="0.85" stroke-width="1.2"/>
        `,
        className,
      );

    case 'FLAG_BASE':
      // Bandiera ancorata saldamente sul piedistallo esagonale
      return svgWrap(
        size,
        `
          <path d="M6.5 3V17.5" stroke-width="1.8"/>
          <path d="M6.5 3.8H17L14.5 7.4L17 11H6.5V3.8Z" fill="currentColor" fill-opacity="0.32"/>
          <path d="M3 20.5L6.5 17.2H12.5L16 20.5H3Z" fill="currentColor" fill-opacity="0.24"/>
        `,
        className,
      );

    case 'FLAG_DROPPED':
      // Bandiera inclinata a terra con indicatore di pericolo
      return svgWrap(
        size,
        `
          <path d="M4.5 19.5L15 5" stroke-width="1.9"/>
          <path d="M13 7.8L20.5 11L15.5 14L17.5 16.5L10.5 11.2L13 7.8Z" fill="currentColor" fill-opacity="0.38"/>
          <path d="M3 20.5H21" stroke-dasharray="2.5 2" stroke-opacity="0.8"/>
        `,
        className,
      );

    case 'ELEVATION':
      // Gradini isometrici di quota h1/h2/h3
      return svgWrap(
        size,
        `
          <path d="M3 19V15H8.5V10.5H14V6H21V19H3Z" fill="currentColor" fill-opacity="0.22"/>
          <path d="M3 19H21" stroke-width="1.8"/>
          <path d="M7.5 8.5L10.5 5.5L13.5 8.5" stroke-width="1.4" stroke-opacity="0.9"/>
        `,
        className,
      );

    case 'SHIELD_ARM':
      // Scudo esagonale stratificato per statistica ARM
      return svgWrap(
        size,
        `
          <path d="M12 2.5L19.5 6.2V12.5C19.5 16.8 16.4 19.9 12 21.5C7.6 19.9 4.5 16.8 4.5 12.5V6.2L12 2.5Z" fill="currentColor" fill-opacity="0.2"/>
          <path d="M12 6V18M8 10.5H16" stroke-opacity="0.7" stroke-width="1.3"/>
        `,
        className,
      );

    case 'DODGE_DIE':
      // Dado sfaccettato / diamante probabilità Schivata
      return svgWrap(
        size,
        `
          <polygon points="12 2.4 20.2 7.2 20.2 16.8 12 21.6 3.8 16.8 3.8 7.2 12 2.4" fill="currentColor" fill-opacity="0.16"/>
          <path d="M3.8 7.2L12 12L20.2 7.2M12 12V21.6" stroke-opacity="0.65" stroke-width="1.2"/>
          <circle cx="8.2" cy="12.5" r="1" fill="currentColor" stroke="none"/>
          <circle cx="15.8" cy="12.5" r="1" fill="currentColor" stroke="none"/>
          <circle cx="12" cy="6.8" r="1" fill="currentColor" stroke="none"/>
          <circle cx="15.8" cy="16.4" r="1" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'HOME':
      return svgWrap(
        size,
        `
          <path d="M3 11L12 3.2L21 11" stroke-width="1.9"/>
          <path d="M5.5 9.8V20H18.5V9.8" fill="currentColor" fill-opacity="0.15"/>
          <path d="M10 20V14.5H14V20"/>
        `,
        className,
      );

    case 'GRID':
      return svgWrap(
        size,
        `
          <rect x="3.5" y="3.5" width="17" height="17" fill="currentColor" fill-opacity="0.08"/>
          <path d="M3.5 9.2H20.5M3.5 14.8H20.5M9.2 3.5V20.5M14.8 3.5V20.5" stroke-opacity="0.85"/>
        `,
        className,
      );

    case 'CAMERA':
      return svgWrap(
        size,
        `
          <path d="M3.5 9V4.5H8M16 4.5H20.5V9M20.5 15V19.5H16M8 19.5H3.5V15" stroke-width="1.7"/>
          <polygon points="12 7.5 16.5 12 12 16.5 7.5 12 12 7.5" fill="currentColor" fill-opacity="0.22"/>
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'RESTART':
      return svgWrap(
        size,
        `
          <path d="M4.5 12A7.5 7.5 0 1 1 7.2 17.8"/>
          <path d="M3.5 6.8V12.2H8.8" fill="currentColor" fill-opacity="0.2"/>
        `,
        className,
      );

    case 'ARROW_RIGHT':
      return svgWrap(
        size,
        `
          <path d="M4 12H19" stroke-width="1.9"/>
          <path d="M13.5 6.5L19.5 12L13.5 17.5"/>
        `,
        className,
      );

    case 'INFO':
      return svgWrap(
        size,
        `
          <polygon points="12 2.5 21.5 12 12 21.5 2.5 12 12 2.5" fill="currentColor" fill-opacity="0.14"/>
          <path d="M12 11V16.2" stroke-width="1.9"/>
          <circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'CHECK':
      return svgWrap(
        size,
        `<path d="M4.5 12.5L9.5 17.5L19.5 6.5" stroke-width="2.2"/>`,
        className,
      );

    case 'CLOSE':
      return svgWrap(
        size,
        `<path d="M6 6L18 18M18 6L6 18" stroke-width="2.1"/>`,
        className,
      );

    case 'PASSIVE':
      return svgWrap(
        size,
        `
          <polygon points="12 2.5 19.8 7 19.8 17 12 21.5 4.2 17 4.2 7 12 2.5" fill="currentColor" fill-opacity="0.2"/>
          <polygon points="12 7.5 15.8 12 12 16.5 8.2 12 12 7.5" fill="currentColor" fill-opacity="0.45"/>
        `,
        className,
      );

    case 'ORBIT':
      return svgWrap(
        size,
        `
          <circle cx="12" cy="12" r="4" fill="currentColor" fill-opacity="0.25"/>
          <ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(-24 12 12)"/>
          <ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(24 12 12)" stroke-opacity="0.6"/>
        `,
        className,
      );

    case 'DRAG':
      return svgWrap(
        size,
        `
          <path d="M3 12H21" stroke-dasharray="2 2" stroke-opacity="0.6"/>
          <path d="M6.8 8.2L3 12L6.8 15.8M17.2 8.2L21 12L17.2 15.8" stroke-width="1.8"/>
          <circle cx="12" cy="12" r="2.2" fill="currentColor" fill-opacity="0.4"/>
        `,
        className,
      );

    case 'BOOK':
      return svgWrap(
        size,
        `
          <path d="M4.5 4.5H10.5C11.4 4.5 12 5.1 12 6V19.5C12 18.6 11.4 18 10.5 18H4.5V4.5Z" fill="currentColor" fill-opacity="0.16"/>
          <path d="M19.5 4.5H13.5C12.6 4.5 12 5.1 12 6V19.5C12 18.6 12.6 18 13.5 18H19.5V4.5Z" fill="currentColor" fill-opacity="0.24"/>
          <path d="M7 8.5H9.8M14.2 8.5H17M7 12H9.8M14.2 12H17" stroke-opacity="0.6" stroke-width="1.2"/>
        `,
        className,
      );

    case 'CONTROLS':
      return svgWrap(
        size,
        `
          <rect x="3" y="6.5" width="18" height="11" rx="2" fill="currentColor" fill-opacity="0.14"/>
          <path d="M7.5 9.8V14.2M5.3 12H9.7" stroke-width="1.8"/>
          <circle cx="15.2" cy="10.8" r="1" fill="currentColor" stroke="none"/>
          <circle cx="17.6" cy="13.2" r="1" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'BOLT_FALL':
      return svgWrap(
        size,
        `
          <path d="M12 3.5V16" stroke-width="1.9"/>
          <path d="M7.5 11.5L12 16.5L16.5 11.5" fill="currentColor" fill-opacity="0.24"/>
          <path d="M4.5 20H19.5" stroke-width="1.8" stroke-dasharray="2.5 2"/>
        `,
        className,
      );

    case 'WARP':
      return svgWrap(
        size,
        `
          <ellipse cx="12" cy="12" rx="9" ry="5" fill="currentColor" fill-opacity="0.18"/>
          <ellipse cx="12" cy="12" rx="5.2" ry="9" stroke-opacity="0.72"/>
          <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'JUMP':
      return svgWrap(
        size,
        `
          <path d="M4 18.5C6.5 7 15.5 7 19.5 14" stroke-width="1.9"/>
          <path d="M15.8 13.8L20 14.5L19.6 10.2" fill="currentColor" fill-opacity="0.28"/>
          <path d="M2.5 20.5H8.5" stroke-width="2"/>
        `,
        className,
      );

    case 'PLASMA':
      return svgWrap(
        size,
        `
          <path d="M12 2.5C15.5 7 18.5 9.8 18.5 14A6.5 6.5 0 0 1 5.5 14C5.5 10.8 7.5 8.5 9.5 6.8C9.8 9.2 11.2 9.8 11.2 9.8C11.8 7.2 12 2.5 12 2.5Z" fill="currentColor" fill-opacity="0.3"/>
          <path d="M12 12.2C13.6 13.8 14.5 15 14.5 16.5A2.5 2.5 0 0 1 9.5 16.5C9.5 15 10.4 13.8 12 12.2Z" fill="currentColor" stroke="none" fill-opacity="0.75"/>
        `,
        className,
      );

    case 'KO':
      return svgWrap(
        size,
        `
          <circle cx="12" cy="11.5" r="7.2" fill="currentColor" fill-opacity="0.2"/>
          <path d="M8.5 9.5L11 12M11 9.5L8.5 12M13 9.5L15.5 12M15.5 9.5L13 12" stroke-width="1.6"/>
          <path d="M9.2 16.5V19.5H14.8V16.5" stroke-width="1.5"/>
        `,
        className,
      );

    case 'KD':
      return svgWrap(
        size,
        `
          <path d="M12 4L14.5 10.5L21 12L14.5 13.5L12 20L9.5 13.5L3 12L9.5 10.5L12 4Z" fill="currentColor" fill-opacity="0.28"/>
          <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'AUDIO_ON':
      return svgWrap(
        size,
        `
          <polygon points="4 9 8.5 9 13.5 5 13.5 19 8.5 15 4 15 4 9" fill="currentColor" fill-opacity="0.2"/>
          <path d="M16.8 8.8A4.8 4.8 0 0 1 16.8 15.2" stroke-width="1.75"/>
          <path d="M19.5 6A8.5 8.5 0 0 1 19.5 18" stroke-opacity="0.7" stroke-width="1.5"/>
        `,
        className,
      );

    case 'AUDIO_OFF':
      return svgWrap(
        size,
        `
          <polygon points="4 9 8.5 9 13.5 5 13.5 19 8.5 15 4 15 4 9" fill="currentColor" fill-opacity="0.16"/>
          <path d="M16.5 9.5L21.5 14.5M21.5 9.5L16.5 14.5" stroke-width="1.9"/>
        `,
        className,
      );

    case 'AUTO_CAM':
      return svgWrap(
        size,
        `
          <rect x="3" y="7" width="12.5" height="10" rx="1.6" fill="currentColor" fill-opacity="0.18"/>
          <polygon points="15.5 10.2 21 7.2 21 16.8 15.5 13.8 15.5 10.2" fill="currentColor" fill-opacity="0.25"/>
          <circle cx="9.2" cy="12" r="2" stroke-width="1.5"/>
          <path d="M6.2 4.2A7.5 7.5 0 0 1 13.5 4.2" stroke-opacity="0.75" stroke-width="1.35"/>
        `,
        className,
      );

    case 'LOCK':
      return svgWrap(
        size,
        `
          <rect x="5" y="10.5" width="14" height="10" rx="2" fill="currentColor" fill-opacity="0.22"/>
          <path d="M8 10.5V7.5A4 4 0 0 1 16 7.5V10.5" stroke-width="1.8"/>
          <circle cx="12" cy="15.5" r="1.3" fill="currentColor" stroke="none"/>
        `,
        className,
      );

    case 'LOG':
      return svgWrap(
        size,
        `
          <path d="M5 6.5H19M5 12H15M5 17.5H11" stroke-width="1.9"/>
          <circle cx="18" cy="17.5" r="1.8" fill="currentColor" fill-opacity="0.4"/>
        `,
        className,
      );

    case 'CHEVRON_DOWN':
      return svgWrap(
        size,
        `<path d="M6 9.5L12 15.5L18 9.5" stroke-width="2"/>`,
        className,
      );

    case 'CHEVRON_UP':
      return svgWrap(
        size,
        `<path d="M6 14.5L12 8.5L18 14.5" stroke-width="2"/>`,
        className,
      );
  }
}

/** Icona bandiera specifica in base a `FlagStatus`. */
export function getFlagStatusIconSvg(status: FlagStatus, size = 13, className = ''): string {
  if (status === 'AT_BASE') return getActionIconSvg('FLAG_BASE', size, className);
  if (status === 'CARRIED') return getActionIconSvg('FLAG_CARRIED', size, className);
  return getActionIconSvg('FLAG_DROPPED', size, className);
}

/** Mirino Orbitale integrato per il logo BLOODORBIT nel Menu Principale. */
export function getOrbitalCrosshairSvg(size = 54, className = 'menu-logo__reticle'): string {
  return `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <circle cx="32" cy="32" r="24" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.35" stroke-dasharray="6 5"/>
    <circle cx="32" cy="32" r="16" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.8"/>
    <ellipse cx="32" cy="32" rx="28" ry="10.5" transform="rotate(-24 32 32)" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.9"/>
    <ellipse cx="32" cy="32" rx="28" ry="10.5" transform="rotate(24 32 32)" stroke="#ff3d7f" stroke-width="1.2" stroke-opacity="0.65"/>
    <path d="M32 3V13M32 51V61M3 32H13M51 32H61" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>
    <polygon points="32 23 41 32 32 41 23 32" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5"/>
    <circle cx="32" cy="32" r="2.6" fill="#ffffff"/>
    <circle cx="52.5" cy="21" r="2.6" fill="currentColor"/>
  </svg>`;
}

/**
 * Corner brackets SVG decorativi luminosi per incorniciare pannelli HUD sfaccettati.
 */
export function getCornerBracketsSvg(className = 'hud-corners'): string {
  return `
    <svg class="${className} ${className}--tl" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M1 15V6L6 1H15" stroke="currentColor" stroke-width="1.5"/>
    </svg>
    <svg class="${className} ${className}--tr" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M1 1H15V10" stroke="currentColor" stroke-width="1.5"/>
    </svg>
    <svg class="${className} ${className}--br" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M15 1V10L10 15H1" stroke="currentColor" stroke-width="1.5"/>
    </svg>
    <svg class="${className} ${className}--bl" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M15 15H1V6" stroke="currentColor" stroke-width="1.5"/>
    </svg>
  `;
}

export function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
