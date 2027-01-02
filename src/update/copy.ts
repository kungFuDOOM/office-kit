/** The line the owner pastes to their bot to pull a newer kit. */
export const UPDATE_LINE = 'Update my Office from https://github.com/kungFuDOOM/office-kit';

/**
 * Copies text with the clipboard API. iPhone Safari often has no working clipboard API, so a hidden
 * textarea and execCommand('copy') stand in when that path is missing or refuses.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission, insecure context, or a browser that only pretends to have the API.
  }
  return copyWithTextarea(text);
}

function copyWithTextarea(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  field.tabIndex = -1;
  // iPhone Safari ignores a field that is display:none or far off screen, so keep a 1px ghost in view.
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '0';
  field.style.width = '1px';
  field.style.height = '1px';
  field.style.padding = '0';
  field.style.border = 'none';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.focus();
  field.select();
  field.setSelectionRange(0, field.value.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  return copied;
}
