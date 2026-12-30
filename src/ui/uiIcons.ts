import type { SportRole } from '../types/game';

/** Icone vettoriali SVG nitide e leggere per ruoli, azioni tattiche e controlli HUD. */
export function getRoleIconSvg(role: SportRole, size = 16): string {
  const common = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  switch (role) {
    case 'ENFORCER':
      return `<svg ${common}><path d="M12 3l8 4v6c0 5-3.5 7.5-8 8-4.5-.5-8-3-8-8V7l8-4z"/><path d="M8.5 12h7M12 8.5v7"/></svg>`;
    case 'STRIKER':
      return `<svg ${common}><path d="M13 2L4 14h6l-1 8 11-12h-6l-1-8z"/></svg>`;
    case 'SUPPORT':
      return `<svg ${common}><polygon points="12 2 20 7 20 17 12 22 4 17 4 7 12 2"/><circle cx="12" cy="12" r="3"/></svg>`;
    case 'WARDEN':
      return `<svg ${common}><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 10h6M9 14h6"/></svg>`;
    case 'BLITZER':
      return `<svg ${common}><path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7l3-7z"/></svg>`;
    case 'QUARTERBACK':
      return `<svg ${common}><circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="3"/></svg>`;
  }
}

export function getActionIconSvg(
  action: 'MOVE' | 'BLOCK' | 'PASS' | 'ABILITY' | 'STANDUP' | 'FINISH' | 'SPRINT' | 'FLAG' | 'HOME',
  size = 18,
): string {
  const common = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  switch (action) {
    case 'MOVE':
      return `<svg ${common}><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>`;
    case 'BLOCK':
      return `<svg ${common}><path d="M12 3l7 3.5v5.5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6.5L12 3z"/><path d="M9 9l6 6M15 9l-6 6"/></svg>`;
    case 'PASS':
      return `<svg ${common}><path d="M3 17c4-8 10-11 18-10"/><path d="M16 4l5 3-4 4"/><circle cx="4" cy="17" r="2"/></svg>`;
    case 'ABILITY':
      return `<svg ${common}><path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4L12 2z"/></svg>`;
    case 'STANDUP':
      return `<svg ${common}><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg>`;
    case 'FINISH':
      return `<svg ${common}><path d="M20 6L9 17l-5-5"/></svg>`;
    case 'SPRINT':
      return `<svg ${common}><path d="M13 2L4 14h6l-1 8 11-12h-6l-1-8z"/></svg>`;
    case 'FLAG':
      return `<svg ${common}><path d="M5 3v18"/><path d="M5 4h11l-2.5 4.5L16 13H5"/></svg>`;
    case 'HOME':
      return `<svg ${common}><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>`;
  }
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
