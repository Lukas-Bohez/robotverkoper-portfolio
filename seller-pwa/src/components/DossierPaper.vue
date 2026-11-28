<script setup lang="ts">
import type { PaperDocument } from '@/lib/paper'

/**
 * The dossier as it is on the paper: the same document (`buildDossierDocument`) that the PDF and the picture are made
 * from, so what the person sees here is what they download.
 */
defineProps<{ doc: PaperDocument }>()
</script>

<template>
  <article class="flex flex-col gap-6 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="dossier-paper">
    <header class="flex flex-col gap-1 border-b border-default pb-4">
      <h2 class="text-card font-semibold" data-testid="paper-title">{{ doc.title }}</h2>
      <p class="text-small text-muted" data-testid="paper-subtitle">{{ doc.subtitle }}</p>
    </header>

    <section v-for="section in doc.sections" :key="section.heading" class="flex flex-col gap-2" data-testid="paper-section">
      <h3 class="text-body font-semibold">{{ section.heading }}</h3>

      <dl v-if="section.rows" class="grid gap-x-4 gap-y-1 text-small sm:grid-cols-[14rem_1fr]">
        <template v-for="row in section.rows" :key="row.label">
          <dt class="text-muted">{{ row.label }}</dt>
          <dd class="mb-2 break-words whitespace-pre-line sm:mb-0">{{ row.value }}</dd>
        </template>
      </dl>

      <p v-for="(paragraph, index) in section.paragraphs" :key="index" class="text-small whitespace-pre-line">{{ paragraph }}</p>

      <div v-if="section.table" class="overflow-x-auto">
        <table class="w-full text-small" data-testid="paper-table">
          <thead>
            <tr class="border-b border-default text-muted">
              <th v-for="(cell, column) in section.table.head" :key="column" scope="col" :class="['py-1 font-medium', section.table.align[column] === 'right' ? 'text-right' : 'text-left']">
                {{ cell }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in section.table.rows" :key="index" class="border-b border-default last:border-b-0">
              <td v-for="(cell, column) in row" :key="column" :class="['py-1 align-top', section.table.align[column] === 'right' ? 'text-right' : 'text-left']">{{ cell }}</td>
            </tr>
          </tbody>
          <tfoot v-if="section.table.total">
            <tr class="border-t border-default font-semibold">
              <td v-for="(cell, column) in section.table.total" :key="column" :class="['py-1', section.table.align[column] === 'right' ? 'text-right' : 'text-left']">{{ cell }}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <ul v-if="section.lines" class="list-disc pl-5 text-small">
        <li v-for="(line, index) in section.lines" :key="index">{{ line }}</li>
      </ul>
    </section>

    <footer class="border-t border-default pt-4 text-caption text-muted">{{ doc.footer }}</footer>
  </article>
</template>
