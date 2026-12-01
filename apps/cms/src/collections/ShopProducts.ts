import type { Access, CollectionConfig } from 'payload'

import { authenticated } from '../access/authenticated'
import { slugField } from '@/fields/slug'
import { requestWaitlistCheck } from '../hooks/requestWaitlistCheck'

// Produkte für den Shop unter /shop der Konglo-App. Bestellungen, Zahlungen
// und Warteliste leben in Supabase; hier stehen nur Inhalt, Preis und Status.
// Die App liest die Collection per REST und prüft Preis und Status bei jeder
// Bestellung frisch — was hier steht, gilt.

const publishedOrAuthenticated: Access = ({ req: { user } }) => {
  if (user) return true
  return { published: { equals: true } }
}

export const ShopProducts: CollectionConfig = {
  slug: 'shop-products',
  labels: { singular: 'Shop-Produkt', plural: 'Shop-Produkte' },
  access: {
    create: authenticated,
    delete: authenticated,
    read: publishedOrAuthenticated,
    update: authenticated,
  },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'category', 'status', 'price', 'published'],
    description:
      'Produkte im Shop (Schwibbögen, Merch). „Bald erhältlich“ zeigt statt des Warenkorbs die Warteliste. Achtung: Sobald ein Produkt sichtbar, „Verfügbar“, mit Preis und auf Lager ist, bekommen alle auf der Warteliste automatisch eine Mail.',
  },
  defaultSort: 'sortOrder',
  hooks: { afterChange: [requestWaitlistCheck] },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Produkt',
          fields: [
            { name: 'title', label: 'Name', type: 'text', required: true },
            {
              name: 'subtitle',
              label: 'Untertitel',
              type: 'text',
              admin: { description: 'z. B. „Schwibbogen mit Teelichtern“' },
            },
            {
              name: 'teaser',
              label: 'Kurztext',
              type: 'textarea',
              admin: { description: 'Ein, zwei Sätze für Übersicht und Detailkopf.' },
            },
            {
              type: 'row',
              fields: [
                {
                  name: 'category',
                  label: 'Kategorie',
                  type: 'select',
                  required: true,
                  defaultValue: 'schwibboegen',
                  options: [
                    { label: 'Schwibbögen', value: 'schwibboegen' },
                    { label: 'Merch', value: 'merch' },
                  ],
                },
                {
                  name: 'status',
                  label: 'Status',
                  type: 'select',
                  required: true,
                  defaultValue: 'soon',
                  options: [
                    { label: 'Verfügbar', value: 'available' },
                    { label: 'Bald erhältlich (Warteliste)', value: 'soon' },
                    { label: 'Ausverkauft (Warteliste)', value: 'soldout' },
                  ],
                },
              ],
            },
            {
              type: 'row',
              fields: [
                {
                  name: 'price',
                  label: 'Preis (€, brutto)',
                  type: 'number',
                  min: 0,
                  admin: {
                    step: 0.01,
                    description: 'Leer lassen, solange der Preis noch nicht feststeht („Preis folgt“).',
                  },
                },
                {
                  name: 'stock',
                  label: 'Bestand',
                  type: 'number',
                  min: 0,
                  admin: {
                    step: 1,
                    description:
                      'Wie viele insgesamt verkauft werden können. Leer = unbegrenzt. Die App zieht offene und bezahlte Bestellungen selbst ab.',
                  },
                },
                {
                  name: 'maxPerOrder',
                  label: 'Höchstens je Bestellung',
                  type: 'number',
                  min: 1,
                  defaultValue: 10,
                  admin: { step: 1 },
                },
              ],
            },
            {
              name: 'costCenter',
              label: 'Kostenstelle (Werkbereich)',
              type: 'select',
              // Werte = Nummer der Kostenstelle 2 in Campai.
              options: [
                { label: 'Basis', value: '50' },
                { label: '3D-Druck', value: '51' },
                { label: 'A-Druck', value: '52' },
                { label: 'Beton', value: '53' },
                { label: 'CNC', value: '54' },
                { label: 'Elektro', value: '55' },
                { label: 'Foto/Film', value: '56' },
                { label: 'Holz', value: '57' },
                { label: 'Laser', value: '59' },
                { label: 'Printshop', value: '61' },
                { label: 'Textil', value: '62' },
                { label: 'Zündstoffe', value: '63' },
                { label: 'Riso', value: '64' },
              ],
              admin: {
                description:
                  'Auf diese Kostenstelle bucht Campai den Erlös. Leer: Schwibbögen → Laser, Merch → Basis.',
              },
            },
            {
              name: 'images',
              label: 'Bilder',
              type: 'upload',
              relationTo: 'media',
              hasMany: true,
              admin: { description: 'Das erste Bild ist das Hauptbild, die übrigen bilden die Galerie.' },
            },
            {
              name: 'variants',
              label: 'Motive / Varianten',
              labels: { singular: 'Variante', plural: 'Varianten' },
              type: 'array',
              admin: {
                description:
                  'Optional. Ist das Produkt verfügbar, wählt man genau eine Variante; auf der Warteliste kann man mehrere ankreuzen.',
              },
              fields: [
                { name: 'label', label: 'Bezeichnung', type: 'text', required: true },
                { name: 'image', label: 'Bild', type: 'upload', relationTo: 'media' },
              ],
            },
          ],
        },
        {
          label: 'Details',
          fields: [
            {
              name: 'description',
              label: 'Beschreibung',
              type: 'textarea',
              admin: { description: 'Absätze durch eine Leerzeile trennen.' },
            },
            {
              name: 'specs',
              label: 'Technische Daten',
              labels: { singular: 'Angabe', plural: 'Angaben' },
              type: 'array',
              fields: [
                {
                  type: 'row',
                  fields: [
                    { name: 'label', label: 'Bezeichnung', type: 'text', required: true },
                    { name: 'value', label: 'Wert', type: 'text', required: true },
                  ],
                },
              ],
            },
            {
              name: 'faq',
              label: 'Häufige Fragen',
              labels: { singular: 'Frage', plural: 'Fragen' },
              type: 'array',
              admin: { description: 'Leer lassen für die allgemeinen Shop-Fragen.' },
              fields: [
                { name: 'question', label: 'Frage', type: 'text', required: true },
                { name: 'answer', label: 'Antwort', type: 'textarea', required: true },
              ],
            },
          ],
        },
        {
          label: 'Bauanleitung',
          fields: [
            { name: 'buildIntro', label: 'Einleitung', type: 'text' },
            {
              name: 'buildSteps',
              label: 'Schritte',
              labels: { singular: 'Schritt', plural: 'Schritte' },
              type: 'array',
              fields: [
                { name: 'title', label: 'Titel', type: 'text', required: true },
                { name: 'text', label: 'Text', type: 'textarea' },
                { name: 'image', label: 'Bild', type: 'upload', relationTo: 'media' },
              ],
            },
            {
              name: 'buildPdf',
              label: 'Anleitung als PDF',
              type: 'upload',
              relationTo: 'media',
            },
            {
              name: 'safetyNote',
              label: 'Sicherheitshinweis',
              type: 'textarea',
            },
          ],
        },
      ],
    },
    ...slugField(),
    {
      name: 'published',
      label: 'Im Shop sichtbar',
      type: 'checkbox',
      defaultValue: false,
      admin: { position: 'sidebar' },
    },
    {
      name: 'sortOrder',
      label: 'Reihenfolge',
      type: 'number',
      defaultValue: 0,
      admin: { position: 'sidebar', description: 'Kleinere Zahlen stehen weiter vorn.' },
    },
  ],
}
