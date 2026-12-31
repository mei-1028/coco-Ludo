import { computed, reactive, readonly, ref, toRefs, watch } from 'vue'

export interface PreferencesState {
  reducedMotion: boolean
  autoMoveOnlyFree: boolean
  nickname: string
}
const prefix = 'ludo:pref:'
function read(key: keyof PreferencesState) {
  try { return localStorage.getItem(prefix + key) } catch { return null }
}
function save(key: keyof PreferencesState, value: boolean|string|null) {
  try {
    if (value === null) localStorage.removeItem(prefix + key)
    else localStorage.setItem(prefix + key, String(value))
  } catch { /* Storage may be blocked in private browsing. */ }
}

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
const system = ref(media?.matches ?? false)
const onChange = (event: MediaQueryListEvent) => { system.value = event.matches }
if (media?.addEventListener) media.addEventListener('change', onChange)
else media?.addListener(onChange)

const raw = read('reducedMotion')
const override = ref(raw === 'true' ? true : raw === 'false' ? false : null)
const state = reactive({
  reducedMotion: computed({
    get: () => override.value ?? system.value,
    set: (value:boolean) => { override.value = value },
  }),
  autoMoveOnlyFree: read('autoMoveOnlyFree') === 'true',
  nickname: read('nickname') ?? '',
})
watch(override, v => save('reducedMotion',v), {flush:'sync'})
watch(() => state.reducedMotion, v => {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('reduced-motion',v)
}, {immediate:true, flush:'sync'})
for (const key of ['autoMoveOnlyFree','nickname'] as const) {
  watch(() => state[key], v => save(key,v), {flush:'sync'})
}

const preferences = {
  ...toRefs(state),
  preferences: readonly(state),
  setReducedMotion(value:boolean) { state.reducedMotion = value },
  setAutoMoveOnlyFree(value:boolean) { state.autoMoveOnlyFree = value },
  setNickname(value:string) { state.nickname = value },
  resetPreferences() {
    override.value = null
    state.autoMoveOnlyFree = false
    state.nickname = ''
  },
}
export type UsePreferencesReturn = typeof preferences
export function usePreferences() { return preferences }
