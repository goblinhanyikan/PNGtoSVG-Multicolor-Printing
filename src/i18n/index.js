import { en } from './en.js';
import { tr } from './tr.js';

export const STRINGS = { en, tr };

export function createI18n(doc = document, storage = localStorage) {
  let currentLang = 'en';
  const t = key => STRINGS[currentLang][key];

  function applyLang(lang) {
    if (!STRINGS[lang]) return;
    currentLang = lang;
    doc.documentElement.lang = lang;
    doc.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (STRINGS[lang][key] !== undefined) el.textContent = STRINGS[lang][key];
    });
    doc.querySelectorAll('[data-i18n-title]').forEach(el => {
      const key = el.getAttribute('data-i18n-title');
      if (STRINGS[lang][key] !== undefined) el.title = STRINGS[lang][key];
    });
    doc.getElementById('drop').innerHTML = t('dropText');
    doc.getElementById('langToggle').textContent = lang === 'en' ? 'TR' : 'EN';
    try { storage.setItem('r2v_lang', lang); } catch (e) {}
  }

  return { t, applyLang, getLang: () => currentLang };
}
