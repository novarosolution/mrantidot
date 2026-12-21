import { Platform } from 'react-native';

/**
 * Browsers draw their own square black focus outline on top of our rounded fields. Every field already
 * shows that it is focused with its own green border, so the browser outline is switched off (web only).
 */
export function installWebInputFocusStyle(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById('mra-input-focus')) return;
  const style = document.createElement('style');
  style.id = 'mra-input-focus';
  style.textContent =
    'input:focus,input:focus-visible,textarea:focus,textarea:focus-visible,select:focus,select:focus-visible{outline:none!important;}';
  document.head.appendChild(style);
}
