<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Robot } from '@/api/types'
import AppDialog from '@/components/AppDialog.vue'
import PageTitle from '@/components/PageTitle.vue'
import QrCode from '@/components/QrCode.vue'
import SelectField from '@/components/SelectField.vue'
import { useAction, useLoad } from '@/composables/useLoad'
import { useMeStore } from '@/stores/me'
import { useRobotsStore } from '@/stores/robots'

const { t } = useI18n()
const me = useMeStore()
const robots = useRobotsStore()
const stock = ref<Robot[]>([])
const form = reactive({ name: '', modelId: '' })
const created = ref<Robot | null>(null)
const create = useAction()

const { loading, error, run } = useLoad(async () => {
  stock.value = await robots.loadStock()
  if (me.can('robots:stock')) await robots.loadModels()
}, () => t('warehouse.loadError'))
onMounted(() => void run())

const models = computed(() => robots.models.map(model => ({
  value: model.id,
  label: `${model.name} · ${t(`robots.kindsShort.${model.kind}`)}`,
})))
const canSubmit = computed(() => form.name.trim().length >= 2 && Boolean(form.modelId) && !create.busy.value)

async function add() {
  if (!canSubmit.value) return
  const robot = await create.run(() => robots.addStock({ name: form.name.trim(), modelId: form.modelId }), t('warehouse.createError'))
  if (!robot) return
  created.value = robot
  form.name = ''
  await run(true)
}
</script>

<template>
  <RouterLink v-if="me.can('companies:read')" :to="{ name: 'companies' }" class="self-start text-small text-(--figma-primary-text)">{{ t('robots.back') }}</RouterLink>
  <PageTitle :title="t('warehouse.title')" :subtitle="t('warehouse.intro')">
    <template #actions><UButton variant="outline" :loading="loading" @click="run()">{{ t('warehouse.refresh') }}</UButton></template>
  </PageTitle>
  <UAlert v-if="error" color="error" variant="subtle" :title="error" />
  <div v-if="loading" role="status" :aria-label="t('robots.loading')"><USkeleton class="h-16 w-full" /></div>
  <div v-else class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
    <section class="min-w-0 rounded-2xl border border-default bg-default px-4 md:px-6" :aria-label="t('warehouse.title')" data-testid="warehouse-list">
      <p v-if="stock.length === 0" class="py-4 text-small text-muted">{{ t('warehouse.empty') }}</p>
      <ul v-else class="divide-y divide-default">
        <li v-for="robot in stock" :key="robot.id" class="flex flex-wrap items-center justify-between gap-2 py-3">
          <div class="min-w-0">
            <span class="block break-words font-medium">{{ robot.name }}</span>
            <span class="text-small text-muted">{{ robot.model?.name }} · {{ robot.serial }}</span>
          </div>
          <UButton size="sm" variant="outline" @click="created = robot">{{ t('warehouse.showQr') }}</UButton>
        </li>
      </ul>
    </section>
    <form v-if="me.can('robots:stock')" class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-6" data-testid="warehouse-form" @submit.prevent="add">
      <h2 class="text-card font-semibold">{{ t('warehouse.register') }}</h2>
      <UFormField :label="t('robots.new.name')" name="name"><UInput v-model="form.name" required minlength="2" maxlength="120" class="w-full" /></UFormField>
      <SelectField v-model="form.modelId" :label="t('robots.new.model')" :placeholder="t('robots.new.modelPlaceholder')" :options="models" />
      <UAlert v-if="create.error.value" color="error" variant="subtle" :title="create.error.value" />
      <UButton type="submit" :disabled="!canSubmit" :loading="create.busy.value">{{ t('warehouse.register') }}</UButton>
    </form>
  </div>
  <AppDialog v-if="created" :title="created.name" :description="created.serial" testid="warehouse-qr" @close="created = null">
    <QrCode :text="created.qrCode" :label="created.serial" class="mx-auto" />
    <UButton class="mt-4 self-center" variant="outline" @click="created = null">{{ t('common.close') }}</UButton>
  </AppDialog>
</template>
