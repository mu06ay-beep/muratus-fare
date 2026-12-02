// Muratus Fare: the yes/no check takes Turkish answers too, and never reads a Turkish no as yes.
import assert from 'node:assert/strict';
import { isYes } from '../safety.mjs';

for (const yes of ['evet', 'Evet', 'tamam', 'olur', 'onayla', 'kur', 'Kur', 'İzin ver', 'izin ver', 'evet, devam', 'Allow', 'yes', 'ok']) assert.equal(isYes(yes), true, `yes: ${yes}`);
for (const no of ['İzin verme', 'izin verme', 'Kurma', 'kurma', 'hayır', 'Hayır', 'evetmiş', "Don't allow", "Don't install", 'no', '', null]) assert.equal(isYes(no), false, `no: ${no}`);
console.log('turkish yes tests: passed');
