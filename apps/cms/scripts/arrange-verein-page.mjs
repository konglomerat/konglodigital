// Bringt die Blöcke der Vereinsseite (Slug „verein“) in die Reihenfolge des
// Entwurfs „Verein“ und füllt einen leeren Hero mit Dachzeile, Text und
// Tasten. Die Galerie „Gemeinsam lernen und arbeiten“ wird zu zwei
// Medienblöcken (angepinnte Fotos neben „Teilen …“ und dem Kalender); ihre
// Bildunterschriften wandern in die Caption der Medien, sofern dort leer.
// Inhalte und Fotos der übrigen Blöcke bleiben unverändert.
// Reihenfolge und Hero-Text: src/lib/verein-content.ts der Website;
// Darstellung: src/app/[lang]/verein/VereinBlocks.tsx.
//
// Ohne --apply nur Probelauf: liest die veröffentlichte Seite über die
// öffentliche API und zeigt die neue Reihenfolge.
//   node scripts/arrange-verein-page.mjs
// Schreiben, mit offenem Tunnel (npm run dev) und .env des CMS — vorher
// wird die Seite nach .db-backups/ gesichert:
//   node --env-file=.env scripts/arrange-verein-page.mjs --apply
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'

import {
  VEREIN_BLOCK_ORDER,
  VEREIN_GALLERY_NAME,
  VEREIN_HERO,
  VEREIN_PHOTOS,
  richTextParagraph,
} from '../../../src/lib/verein-content.ts'

const apply = process.argv.includes('--apply')

const hasText = (value) => JSON.stringify(value ?? {}).includes('"text":"')

const mediaId = (value) => (value && typeof value === 'object' ? value.id : value)

/** Die Galerie wird zu je einem Medienblock pro Foto (nur, wenn es die noch nicht gibt). */
const splitGallery = (layout) => {
  const gallery = layout.find((block) => block.blockType === 'gallery' && block.blockName === VEREIN_GALLERY_NAME)
  if (!gallery || layout.some((block) => VEREIN_PHOTOS.some((photo) => photo.blockName === block.blockName))) {
    return { layout, photos: [] }
  }
  const photos = VEREIN_PHOTOS.flatMap((photo) => {
    const item = gallery.items?.[photo.galleryIndex]
    return item?.media ? [{ ...photo, media: mediaId(item.media) }] : []
  })
  assert.equal(photos.length, VEREIN_PHOTOS.length, 'Die Galerie hat nicht die erwarteten zwei Fotos.')
  const blocks = photos.map((photo) => ({ blockType: 'mediaBlock', blockName: photo.blockName, media: photo.media }))
  return { layout: [...layout.filter((block) => block !== gallery), ...blocks], photos }
}

/** Blöcke nach VEREIN_BLOCK_ORDER; unbekannte behalten ihren Platz hinter dem Vorgänger. */
const arrange = (layout) => {
  const rank = (block) => VEREIN_BLOCK_ORDER.indexOf(block.blockName ?? '')
  const known = layout.filter((block) => rank(block) >= 0).sort((a, b) => rank(a) - rank(b))
  const result = [...known]
  layout.forEach((block, index) => {
    if (rank(block) >= 0) return
    const before = layout.slice(0, index).reverse().find((candidate) => result.includes(candidate))
    result.splice(before ? result.indexOf(before) + 1 : 0, 0, block)
  })
  return result
}

const summary = (layout) =>
  layout.map((block) => `  ${(block.blockType ?? '').padEnd(10)} ${block.blockName ?? ''}`).join('\n')

if (!apply) {
  const base = (process.env.PAYLOAD_CMS_URL || 'https://backend.konglomerat.org').replace(/\/+$/, '')
  const response = await fetch(`${base}/api/pages?where[slug][equals]=verein&depth=0&limit=1`)
  assert.ok(response.ok, `CMS antwortet mit ${response.status}`)
  const page = (await response.json()).docs?.[0]
  assert.ok(page, 'Keine veröffentlichte Seite „verein“ gefunden.')
  const { layout, photos } = splitGallery(page.layout)
  const missing = VEREIN_BLOCK_ORDER.filter((name) => !layout.some((block) => block.blockName === name))
  console.log(`Jetzt:\n${summary(page.layout)}\n\nNachher:\n${summary(arrange(layout))}`)
  for (const photo of photos) console.log(`\nMedium ${photo.media}: Caption „${photo.caption}“, falls leer`)
  if (missing.length) console.log(`\nNicht gefunden (Blockname geändert?): ${missing.join(', ')}`)
  console.log(`\nHero-Text: ${hasText(page.hero?.richText) ? 'bleibt' : 'wird gesetzt'}, Hero-Tasten: ${page.hero?.links?.length ? 'bleiben' : 'werden gesetzt'}`)
  console.log('\nZum Schreiben: node --env-file=.env scripts/arrange-verein-page.mjs --apply')
  process.exit(0)
}

const db = new URL(process.env.POSTGRES_URL || 'postgres://invalid')
assert.ok(
  ['127.0.0.1', 'localhost'].includes(db.hostname),
  'Nur über den lokalen Tunnel oder eine lokale Datenbank (POSTGRES_URL auf 127.0.0.1).',
)

const { getPayload } = await import('payload')
const { default: config } = await import('../src/payload.config.ts')
const payload = await getPayload({ config })
try {
  const { docs } = await payload.find({
    collection: 'pages', draft: true, depth: 0, limit: 2,
    where: { slug: { equals: 'verein' } },
  })
  assert.equal(docs.length, 1, 'Genau eine Vereinsseite erwartet.')
  const page = docs[0]

  await mkdir('.db-backups', { recursive: true })
  const backup = `.db-backups/verein-before-arrange-${Date.now()}.json`
  await writeFile(backup, JSON.stringify(page, null, 2), { mode: 0o600 })

  const { layout: split, photos } = splitGallery(page.layout ?? [])
  for (const photo of photos) {
    const media = await payload.findByID({ collection: 'media', id: photo.media, depth: 0 })
    if (JSON.stringify(media.caption ?? {}).includes('"text":"')) continue
    await payload.update({ collection: 'media', id: photo.media, data: { caption: richTextParagraph(photo.caption) } })
  }
  const layout = arrange(split)
  const saved = await payload.update({
    collection: 'pages',
    id: page.id,
    depth: 0,
    data: {
      hero: {
        ...page.hero,
        richText: hasText(page.hero?.richText) ? page.hero.richText : VEREIN_HERO.richText,
        links: page.hero?.links?.length ? page.hero.links : VEREIN_HERO.links,
      },
      layout,
      _status: 'published',
    },
  })
  assert.deepEqual(saved.layout.map((block) => block.blockName), layout.map((block) => block.blockName))
  console.log(`Seite ${saved.id} neu geordnet, Sicherung: ${backup}\n${summary(saved.layout)}`)
} finally {
  await payload.db.destroy()
}
