import { AVATAR_TINTS, esc, generatePassword, initials } from './shared.js';

let toastTimer = null;
export function toast(message) {
  const element = document.querySelector('#toast');
  if (!element) return;
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 2600);
}

const backdrop = document.querySelector('#modalBackdrop');
let modalTrigger = null;

export function openModal(html, onMount) {
  if (!backdrop) return;
  if (!backdrop.classList.contains('open')) modalTrigger = document.activeElement;
  const body = document.querySelector('#modalBody');
  body.innerHTML = html;
  backdrop.inert = false;
  backdrop.setAttribute('aria-hidden', 'false');
  backdrop.classList.add('open');
  if (document.querySelector('#appShell')) document.querySelector('#appShell').inert = true;
  document.body.classList.add('modal-open');
  const heading = body.querySelector('h2');
  if (heading) {
    heading.id = 'modalTitle';
    backdrop.querySelector('.modal').setAttribute('aria-labelledby', 'modalTitle');
  }
  if (onMount) onMount(body);
  (body.querySelector('input, select, button') || backdrop.querySelector('#modalClose')).focus();
}

export function modalTriggerElement() {
  return modalTrigger;
}

export function setModalTrigger(element) {
  modalTrigger = element;
}

export function closeModal() {
  if (!backdrop) return;
  backdrop.classList.remove('open');
  if (document.querySelector('#appShell')) document.querySelector('#appShell').inert = false;
  document.body.classList.remove('modal-open');
  if (modalTrigger && modalTrigger.isConnected) modalTrigger.focus();
  backdrop.inert = true;
  backdrop.setAttribute('aria-hidden', 'true');
}

export function modalHeadingHTML(label, title, subtitle) {
  return `<div class="modal-label">${esc(label)}</div>
    <h2>${esc(title)}</h2>
    <p class="modal-subtitle">${esc(subtitle)}</p>`;
}

export function primaryButtonHTML(id, label, full = false) {
  return `<button class="primary-btn${full ? ' full' : ''}" id="${id}">${esc(label)}</button>`;
}

export function passwordFieldHTML(id, label, type) {
  return `<label>${esc(label)}<input id="${id}" type="${type}" minlength="4" maxlength="128" value="${esc(generatePassword())}" autocomplete="new-password"></label>`;
}

let self = { id: '', tint: 0 };
export function setSelfTint(id, tint) {
  self = { id, tint };
}

function tintOf(person) {
  if (person && typeof person === 'object' && person.id === self.id) return AVATAR_TINTS[self.tint % AVATAR_TINTS.length];
  let hash = 0;
  const name = typeof person === 'string' ? person : (person && person.name) || '?';
  for (const symbol of name) hash = (hash * 31 + symbol.charCodeAt(0)) % 1000;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length];
}

export function avatarHTML(person, className = 'mini-avatar') {
  const name = typeof person === 'string' ? person : (person && person.name) || '?';
  return `<span class="${className} avatar-tint" style="background:${tintOf(person)}">${esc(initials(name))}</span>`;
}

function copyIconHTML() {
  return '<svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.5v-1a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
}

export function copyButtonHTML(value, label) {
  return `<button type="button" class="admin-copy" data-copy="${esc(value)}" title="Скопировать: ${esc(value)}" aria-label="Скопировать ${esc(label || 'id')}">${copyIconHTML()}<span>${esc(value)}</span></button>`;
}

export function bindCopyButtons(root) {
  root.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async event => {
    event.stopPropagation();
    await copyText(button.dataset.copy);
  }));
}

export async function copyText(value) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
      toast('Скопировано');
      return;
    }
  } catch (error) {
    /* ниже резервный способ */
  }
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch (error) {
    copied = false;
  }
  area.remove();
  toast(copied ? 'Скопировано' : 'Не удалось скопировать');
}

if (document.querySelector('#modalClose')) document.querySelector('#modalClose').addEventListener('click', closeModal);
let backdropPressStarted = false;
if (backdrop) backdrop.addEventListener('pointerdown', event => {
  backdropPressStarted = event.target === backdrop;
});
if (backdrop) backdrop.addEventListener('pointerup', event => {
  if (backdropPressStarted && event.target === backdrop) closeModal();
  backdropPressStarted = false;
});
if (backdrop) backdrop.addEventListener('pointercancel', () => {
  backdropPressStarted = false;
});
if (backdrop) backdrop.addEventListener('click', event => {
  if (event.target === backdrop) event.preventDefault();
});
document.addEventListener('keydown', event => {
  if (!backdrop || !backdrop.classList.contains('open')) return;
  if (event.key === 'Escape') closeModal();
  if (event.key === 'Tab') {
    const controls = [...backdrop.querySelectorAll('button:not(:disabled), input, select, [tabindex="0"]')].filter(element => element.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});