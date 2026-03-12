#!/usr/bin/env node
/**
 * Aggiorna userInfo e userId per tutti i tips_posts creati oggi e ieri.
 *
 * Uso: node update-userinfo-today.js [--dry-run] [--confirm]
 */

'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');
const { NOMADS_USER_INFO } = require('./shared/models');

const COLLECTION = 'tips_posts';
const BATCH_SIZE = 500;
const DB_ID = process.env.FIREBASE_DATABASE_ID || 'nomads-eu-prod';

async function main() {
  const dryRun = !process.argv.includes('--confirm');

  if (dryRun) {
    console.log('\n⚠️  DRY RUN – nessuna modifica. Usa --confirm per applicare.\n');
  }

  // Init Firebase
  if (!admin.apps.length) {
    try {
      const keysPath = path.join(__dirname, 'keys.json');
      const serviceAccount = require(keysPath);
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    } catch (err) {
      console.error('❌ keys.json non trovato. Copia le credenziali Firebase in pipeline/keys.json');
      process.exit(1);
    }
  }

  const firestore = getFirestore(admin.app(), DB_ID);

  // Inizio di ieri (UTC) – include 11 e 12 marzo
  const now = new Date();
  const startOfYesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 0, 0, 0));
  const startTimestamp = admin.firestore.Timestamp.fromDate(startOfYesterday);

  console.log(`📅 Cerco tips_posts creati dal ${startOfYesterday.toISOString()} (ieri e oggi)...\n`);

  const snapshot = await firestore
    .collection(COLLECTION)
    .where('createdAt', '>=', startTimestamp)
    .orderBy('createdAt', 'asc')
    .limit(3000)
    .get();

  const docs = snapshot.docs;
  console.log(`📋 Trovati ${docs.length} documenti\n`);

  if (docs.length === 0) {
    console.log('Nessun documento da aggiornare.');
    process.exit(0);
  }

  const userInfo = {
    userId: NOMADS_USER_INFO.userId,
    username: NOMADS_USER_INFO.username,
    userImg: NOMADS_USER_INFO.userImg,
    userRef: NOMADS_USER_INFO.userRef,
  };

  let updated = 0;
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const chunk = docs.slice(i, i + BATCH_SIZE);
    const batch = firestore.batch();

    for (const doc of chunk) {
      batch.update(doc.ref, {
        userId: userInfo.userId,
        userInfo,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      updated++;
    }

    if (!dryRun) {
      await batch.commit();
    }
    process.stdout.write(`\r   Aggiornati ${Math.min(i + BATCH_SIZE, docs.length)}/${docs.length}...`);
  }

  console.log(`\n\n✅ ${dryRun ? 'Simulazione:' : 'Completato:'} ${updated} documenti ${dryRun ? 'da aggiornare' : 'aggiornati'}`);
  if (dryRun) {
    console.log('\n   Esegui con --confirm per applicare le modifiche.\n');
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ Errore:', err.message);
  process.exit(1);
});
