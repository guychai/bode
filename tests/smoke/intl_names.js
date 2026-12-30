// Names of months and days that stand alone, in ranges and in other calendars, where a language has forms of their own for them.
'use strict';
const assert = require('assert'), at = (m) => Date.UTC(2003, m, 1 + m);
const list = (locale, options, n = 12) => Array.from({ length: n }, (_, i) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options }).format(n === 7 ? Date.UTC(2001, 0, 1 + i) : at(i))).join(' ');
assert.strictEqual(list('pl', { month: 'narrow' }), 'S L M K M C L S W P L G');
assert.strictEqual(list('pl', { month: 'narrow', day: 'numeric' }), '1 s 2 l 3 m 4 k 5 m 6 c 7 l 8 s 9 w 10 p 11 l 12 g');
assert.strictEqual(list('ru', { month: 'short' }), 'янв. февр. март апр. май июнь июль авг. сент. окт. нояб. дек.');
assert.strictEqual(list('ru', { month: 'short', day: 'numeric' }), '1 янв. 2 февр. 3 мар. 4 апр. 5 мая 6 июн. 7 июл. 8 авг. 9 сент. 10 окт. 11 нояб. 12 дек.');
assert.strictEqual(list('uk', { month: 'narrow' }), 'С Л Б К Т Ч Л С В Ж Л Г');
assert.strictEqual(list('fi', { weekday: 'long' }, 7), 'maanantai tiistai keskiviikko torstai perjantai lauantai sunnuntai');
assert.strictEqual(list('mn', { weekday: 'long' }, 7), 'Даваа Мягмар Лхагва Пүрэв Баасан Бямба Ням');
assert.strictEqual(new Intl.DateTimeFormat('pl', { month: 'narrow', timeZone: 'UTC' }).formatRange(at(1), at(2)).replace(/\s/g, ' '), 'L – M');
assert.strictEqual(list('pl', { month: 'narrow', calendar: 'buddhist' }), 'S L M K M C L S W P L G');
