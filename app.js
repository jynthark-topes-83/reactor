const STORAGE_KEY = 'screen-budget-state'
const RELOAD_RESUME_KEY = 'screen-budget-reload-resume'
const HOUR_IN_MS = 60 * 60 * 1000
const DAY_IN_MS = 24 * 60 * 60 * 1000
const DEFAULT_STATUS_MESSAGE = 'Tracking your daily time budget locally in this browser.'
const EASTER_EGG_STATUS_MESSAGE = 'Overdrive unlocked. The hidden reactor state will stay live for 12 seconds.'
const EASTER_EGG_CLICK_TARGET = 6
const EASTER_EGG_CLICK_WINDOW_MS = 3200
const EASTER_EGG_DURATION_MS = 12000
const OVERDRIVE_BANNER_PREFIX = 'OVERDRIVE'
let alertAudioContext = null

const todayKey = (time = Date.now()) => {
  const date = new Date(time)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

const formatDuration = (milliseconds) => {
  const roundedSeconds = Math.max(0, Math.floor(milliseconds / 1000))
  const hours = Math.floor(roundedSeconds / 3600)
  const minutes = Math.floor((roundedSeconds % 3600) / 60)
  const seconds = roundedSeconds % 60

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
  }

  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

const formatClockTime = (time) => {
  if (!time) {
    return 'Not running'
  }

  return new Intl.DateTimeFormat([], {
    hour: 'numeric',
    minute: '2-digit',
  }).format(time)
}

const formatHistoryDate = (isoDate) => {
  const [year, month, day] = String(isoDate).split('-').map(Number)

  if (!year || !month || !day) {
    return isoDate
  }

  return new Intl.DateTimeFormat([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(year, month - 1, day))
}

const formatAmount = (value) => {
  const safeValue = Number.isFinite(value) ? value : 0

  return new Intl.NumberFormat([], {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeValue)
}

const normalizePointValue = (value) => {
  if (!Number.isFinite(value) || value < 0) {
    return 0
  }

  return Math.round(value * 100) / 100
}

const calculateDailyPointScore = (durationMs, pointTarget) => {
  const safeDurationMs = Math.max(0, durationMs)
  const safePointTarget = normalizePointValue(pointTarget)

  if (safeDurationMs === 0 || safePointTarget === 0) {
    return null
  }

  return normalizePointValue(safePointTarget / (safeDurationMs / HOUR_IN_MS))
}

const getRecentAverageMs = (records, days) => {
  if (!records.length) {
    return { averageMs: 0, days: 0 }
  }

  const recent = [...records]
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, days)
  const total = recent.reduce((sum, record) => sum + Math.max(0, record.totalMs), 0)

  return { averageMs: total / recent.length, days: recent.length }
}

const getBudgetMeta = ({ dailyLimitMs, todayTotalMs, remainingMs, progressRatio, isOverLimit, trackRatio }) => {
  if (dailyLimitMs === null) {
    return {
      tone: 'is-free',
      fillPct: trackRatio * 100,
      label: 'Free play — no cap set',
    }
  }

  if (isOverLimit) {
    return {
      tone: 'is-over',
      fillPct: 100,
      label: `${formatDuration(todayTotalMs - dailyLimitMs)} over your ${formatDuration(dailyLimitMs)} limit`,
    }
  }

  return {
    tone: progressRatio >= 0.85 ? 'is-close' : 'is-clean',
    fillPct: progressRatio * 100,
    label: `${formatDuration(remainingMs)} left of ${formatDuration(dailyLimitMs)}`,
  }
}

const formatLimitInputValue = (limitSeconds) => {
  if (!Number.isFinite(limitSeconds) || limitSeconds <= 0) {
    return ''
  }

  if (limitSeconds % 60 === 0) {
    return String(limitSeconds / 60)
  }

  const hours = Math.floor(limitSeconds / 3600)
  const minutes = Math.floor((limitSeconds % 3600) / 60)
  const seconds = limitSeconds % 60

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
  }

  return `${Math.floor(limitSeconds / 60)}:${seconds.toString().padStart(2, '0')}`
}

const parseLimitInputValue = (rawValue) => {
  const normalizedValue = rawValue.trim()

  if (!normalizedValue) {
    return null
  }

  if (normalizedValue.includes(':')) {
    const parts = normalizedValue.split(':').map((part) => part.trim())

    if (parts.length < 2 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) {
      return null
    }

    if (parts.length === 2) {
      const [minutes, seconds] = parts.map(Number)

      if (seconds >= 60) {
        return null
      }

      const totalSeconds = minutes * 60 + seconds

      return totalSeconds > 0 ? totalSeconds : null
    }

    const [hours, minutes, seconds] = parts.map(Number)

    if (minutes >= 60 || seconds >= 60) {
      return null
    }

    const totalSeconds = hours * 3600 + minutes * 60 + seconds

    return totalSeconds > 0 ? totalSeconds : null
  }

  const parsedValue = Number(normalizedValue)

  if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
    return null
  }

  return Math.round(parsedValue * 60)
}

const getReactorStateMeta = (dailyLimitMs, todayTotalMs, isOverdrive = false) => {
  if (isOverdrive) {
    return {
      tone: 'overdrive',
      sceneClass: 'reactor-state--overload reactor-state--overdrive',
      modeLabel: 'Overdrive',
      statusLine: 'Reactor status: overdrive',
      caption: 'Hidden overdrive engaged. The core is running hot for a short burst.',
    }
  }

  if (dailyLimitMs === null) {
    return {
      tone: 'idle',
      sceneClass: 'reactor-state--idle',
      modeLabel: 'Idle Core',
      statusLine: 'Reactor status: idle',
      caption: 'Reactor idle. The core stays cool while you run free.',
    }
  }

  const loadRatio = dailyLimitMs <= 0 ? 0 : todayTotalMs / dailyLimitMs

  if (loadRatio >= 1) {
    return {
      tone: 'overload',
      sceneClass: 'reactor-state--overload',
      modeLabel: 'Core Trip',
      statusLine: 'Reactor status: overload',
      caption: 'Reactor overload. The core has crossed the limit and the alarm should trip.',
    }
  }

  if (loadRatio >= 0.85) {
    return {
      tone: 'warning',
      sceneClass: 'reactor-state--warning',
      modeLabel: 'High Load',
      statusLine: 'Reactor status: warning',
      caption: 'Reactor load is rising fast. The core is entering the warning band.',
    }
  }

  return {
    tone: 'stable',
    sceneClass: 'reactor-state--stable',
    modeLabel: 'Load Watch',
    statusLine: 'Reactor status: stable',
    caption: 'Reactor load climbs with screen time. Hit the red zone and the core trips the alarm.',
  }
}

const clampRecords = (records) => {
  const ordered = [...records]
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 14)

  return ordered.sort((left, right) => left.date.localeCompare(right.date))
}

const getAlertAudioContext = async () => {
  if (typeof window.AudioContext === 'undefined' && typeof window.webkitAudioContext === 'undefined') {
    return null
  }

  const AudioCtor = window.AudioContext || window.webkitAudioContext

  if (!alertAudioContext) {
    alertAudioContext = new AudioCtor()
  }

  if (alertAudioContext.state === 'suspended') {
    try {
      await alertAudioContext.resume()
    } catch {
      return alertAudioContext
    }
  }

  return alertAudioContext
}

const playAlertTone = async () => {
  const audioContext = await getAlertAudioContext()

  if (!audioContext || audioContext.state !== 'running') {
    return false
  }

  const startTime = audioContext.currentTime
  const pulses = [
    { frequency: 784, type: 'square', offset: 0, duration: 0.16, peak: 0.16 },
    { frequency: 622, type: 'square', offset: 0.18, duration: 0.16, peak: 0.15 },
    { frequency: 784, type: 'square', offset: 0.36, duration: 0.18, peak: 0.16 },
  ]

  pulses.forEach((pulse) => {
    const oscillator = audioContext.createOscillator()
    const gain = audioContext.createGain()
    const noteStart = startTime + pulse.offset
    const noteEnd = noteStart + pulse.duration

    oscillator.type = pulse.type
    oscillator.frequency.setValueAtTime(pulse.frequency, noteStart)
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(180, pulse.frequency * 0.92), noteEnd)

    gain.gain.setValueAtTime(0.001, noteStart)
    gain.gain.exponentialRampToValueAtTime(pulse.peak, noteStart + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.001, noteEnd)

    oscillator.connect(gain)
    gain.connect(audioContext.destination)

    oscillator.start(noteStart)
    oscillator.stop(noteEnd)
  })

  return true
}

const playOverdriveBurst = async () => {
  const audioContext = await getAlertAudioContext()

  if (!audioContext || audioContext.state !== 'running') {
    return false
  }

  const startTime = audioContext.currentTime
  const frequencies = [330, 494, 659, 988]

  frequencies.forEach((frequency, index) => {
    const oscillator = audioContext.createOscillator()
    const gain = audioContext.createGain()
    const noteStart = startTime + index * 0.09
    const noteEnd = noteStart + 0.22

    oscillator.type = index < frequencies.length - 1 ? 'sawtooth' : 'triangle'
    oscillator.frequency.setValueAtTime(frequency, noteStart)
    oscillator.frequency.exponentialRampToValueAtTime(frequency * 1.18, noteEnd)

    gain.gain.setValueAtTime(0.001, noteStart)
    gain.gain.exponentialRampToValueAtTime(0.18, noteStart + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.001, noteEnd)

    oscillator.connect(gain)
    gain.connect(audioContext.destination)
    oscillator.start(noteStart)
    oscillator.stop(noteEnd)
  })

  return true
}

const sendNotificationPreview = () => {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false
  }

  try {
    const notification = new Notification('Reactor test', {
      body: 'If you saw or heard this, alerts are working.',
      tag: 'screen-budget-preview',
    })

    window.setTimeout(() => notification.close(), 5000)
    return true
  } catch {
    return false
  }
}

const readStoredState = () => {
  const fallback = {
    dailyLimitSeconds: null,
    hourlyPointTarget: 0,
    reminderMode: 'both',
    autoStart: false,
    records: [],
    activeSessionStart: null,
    alertedForDate: null,
  }

  const rawValue = window.localStorage.getItem(STORAGE_KEY)

  if (!rawValue) {
    return fallback
  }

  try {
    const parsed = JSON.parse(rawValue)

    return {
      dailyLimitSeconds:
        typeof parsed.dailyLimitSeconds === 'number' && parsed.dailyLimitSeconds > 0
          ? Math.round(parsed.dailyLimitSeconds)
          : typeof parsed.dailyLimitMinutes === 'number' && parsed.dailyLimitMinutes > 0
            ? Math.round(parsed.dailyLimitMinutes * 60)
            : fallback.dailyLimitSeconds,
      hourlyPointTarget:
        typeof parsed.hourlyPointTarget === 'number' && parsed.hourlyPointTarget >= 0
          ? normalizePointValue(parsed.hourlyPointTarget)
          : typeof parsed.dailyPointBudget === 'number' && parsed.dailyPointBudget >= 0
            ? normalizePointValue(parsed.dailyPointBudget)
          : typeof parsed.hourlyPointRate === 'number' && parsed.hourlyPointRate >= 0
            ? normalizePointValue(parsed.hourlyPointRate)
            : typeof parsed.dailyAmount === 'number' && parsed.dailyAmount >= 0
              ? normalizePointValue(parsed.dailyAmount)
              : fallback.hourlyPointTarget,
      reminderMode:
        parsed.reminderMode === 'sound' ||
        parsed.reminderMode === 'notification' ||
        parsed.reminderMode === 'both' ||
        parsed.reminderMode === 'silent'
          ? parsed.reminderMode
          : fallback.reminderMode,
      autoStart: Boolean(parsed.autoStart),
      records: Array.isArray(parsed.records)
        ? parsed.records
            .filter((record) => typeof record?.date === 'string' && typeof record?.totalMs === 'number')
            .map((record) => ({
              date: record.date,
              totalMs: Math.max(0, record.totalMs),
              pointTarget: normalizePointValue(
                record.pointTarget ?? record.pointBudget ?? parsed.hourlyPointTarget ?? parsed.dailyPointBudget ?? parsed.hourlyPointRate ?? parsed.dailyAmount,
              ),
            }))
        : fallback.records,
      activeSessionStart:
        typeof parsed.activeSessionStart === 'number' ? parsed.activeSessionStart : fallback.activeSessionStart,
      alertedForDate:
        typeof parsed.alertedForDate === 'string' ? parsed.alertedForDate : fallback.alertedForDate,
    }
  } catch {
    return fallback
  }
}

const resolveRecordsWithSession = (records, activeSessionStart, now, hourlyPointTarget) => {
  if (!activeSessionStart) {
    return clampRecords(records)
  }

  const sessionStartDate = new Date(activeSessionStart)
  const startOfSessionDay = new Date(
    sessionStartDate.getFullYear(),
    sessionStartDate.getMonth(),
    sessionStartDate.getDate(),
  )
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)

  const resolvedPointTarget = normalizePointValue(hourlyPointTarget)
  const merged = new Map(
    records.map((record) => [
      record.date,
      {
        totalMs: record.totalMs,
        pointTarget: normalizePointValue(record.pointTarget),
      },
    ]),
  )

  for (let cursor = startOfSessionDay.getTime(); cursor <= startOfToday.getTime(); cursor += DAY_IN_MS) {
    const date = todayKey(cursor)
    const segmentStart = Math.max(activeSessionStart, cursor)
    const segmentEnd = Math.min(now, cursor + DAY_IN_MS)
    const segmentMs = Math.max(0, segmentEnd - segmentStart)

    if (segmentMs > 0) {
      const existing = merged.get(date) ?? { totalMs: 0, pointTarget: resolvedPointTarget }

      merged.set(date, {
        totalMs: existing.totalMs + segmentMs,
        pointTarget: existing.pointTarget || resolvedPointTarget,
      })
    }
  }

  return clampRecords(
    Array.from(merged.entries()).map(([date, record]) => ({
      date,
      totalMs: record.totalMs,
      pointTarget: record.pointTarget,
    })),
  )
}

const saveState = (state) => {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
}

const readReloadResume = () => {
  const rawValue = window.sessionStorage.getItem(RELOAD_RESUME_KEY)

  if (!rawValue) {
    return null
  }

  try {
    const parsed = JSON.parse(rawValue)

    return typeof parsed?.resumeStart === 'number' ? parsed : null
  } catch {
    return null
  }
}

const clearReloadResume = () => {
  window.sessionStorage.removeItem(RELOAD_RESUME_KEY)
}

const getNotificationEnvironment = () => {
  if (typeof Notification === 'undefined') {
    return {
      supported: false,
      permission: 'unsupported',
      label: 'unsupported',
      message: 'This browser does not support browser notifications.',
    }
  }

  if (window.location.protocol === 'file:') {
    return {
      supported: false,
      permission: Notification.permission,
      label: `${Notification.permission} via local file`,
      message: 'Browser notifications are unreliable from a local file. Open the app on localhost or https for browser popups.',
    }
  }

  if (!window.isSecureContext) {
    return {
      supported: false,
      permission: Notification.permission,
      label: `${Notification.permission} on insecure page`,
      message: 'Browser notifications need a secure page such as localhost or https.',
    }
  }

  return {
    supported: true,
    permission: Notification.permission,
    label: Notification.permission,
    message:
      Notification.permission === 'granted'
        ? 'Browser notifications are ready.'
        : Notification.permission === 'denied'
          ? 'Browser notifications are blocked for this page in the browser settings.'
          : 'Choose a warning mode that includes notifications to allow browser notifications.',
  }
}

const baseDocumentTitle = document.title
let titleAlarmTimer = null
const reloadResume = readReloadResume()
let refreshTimerId = null

const setTitleAlarmActive = (isActive) => {
  if (!isActive) {
    if (titleAlarmTimer) {
      window.clearInterval(titleAlarmTimer)
      titleAlarmTimer = null
    }

    document.title = baseDocumentTitle
    return
  }

  if (titleAlarmTimer) {
    return
  }

  let showAlertTitle = false
  titleAlarmTimer = window.setInterval(() => {
    showAlertTitle = !showAlertTitle
    document.title = showAlertTitle ? 'TIME TO STOP - Reactor' : baseDocumentTitle
  }, 900)
}

const state = {
  ...readStoredState(),
  now: Date.now(),
  statusMessage: DEFAULT_STATUS_MESSAGE,
  notificationPermission:
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  alarmVisible: false,
  easterEggUntil: null,
  secretTapCount: 0,
  secretTapDeadline: 0,
  settingsOpen: false,
}

if (reloadResume) {
  state.activeSessionStart = reloadResume.resumeStart
  state.statusMessage = 'Tracking resumed after refresh.'
  clearReloadResume()
}

if (state.autoStart && !state.activeSessionStart) {
  state.activeSessionStart = Date.now()
}

const app = document.querySelector('#app')

const isEasterEggActive = (time = Date.now()) => {
  return typeof state.easterEggUntil === 'number' && state.easterEggUntil > time
}

const syncEasterEggState = (time = Date.now()) => {
  if (!state.easterEggUntil || state.easterEggUntil > time) {
    return false
  }

  state.easterEggUntil = null
  state.secretTapCount = 0
  state.secretTapDeadline = 0

  if (state.statusMessage === EASTER_EGG_STATUS_MESSAGE) {
    state.statusMessage = DEFAULT_STATUS_MESSAGE
  }

  return true
}

const getOverdriveSecondsLeft = (time = Date.now()) => {
  if (!isEasterEggActive(time)) {
    return 0
  }

  return Math.max(1, Math.ceil((state.easterEggUntil - time) / 1000))
}

const renderBootMessage = (title, message) => {
  if (!app) {
    return
  }

  app.innerHTML = `
    <main class="boot-shell" aria-live="assertive">
      <section class="boot-card">
        <p class="boot-label">Reactor</p>
        <h1 class="boot-title">${title}</h1>
        <p class="boot-copy">${message}</p>
      </section>
    </main>
  `
}

const safeRender = () => {
  try {
    render()
  } catch (error) {
    console.error('Reactor render failed.', error)
    renderBootMessage('Reload needed', 'The app did not finish rendering after refresh. Reload once more to recover.')
  }
}

const startRefreshTimer = () => {
  if (refreshTimerId !== null) {
    return
  }

  refreshTimerId = window.setInterval(() => {
    state.now = Date.now()
    const easterEggChanged = syncEasterEggState(state.now)
    triggerLimitAlert()

    if (!state.activeSessionStart && !state.alarmVisible && !isEasterEggActive(state.now) && !easterEggChanged) {
      return
    }

    if (isEditingSettings()) {
      return
    }

    updateLiveUi()
  }, 1000)
}

const getSettingsDraft = () => {
  const settingsForm = app.querySelector('#settings-form')

  if (!settingsForm) {
    return {
      limitValue: formatLimitInputValue(state.dailyLimitSeconds),
      pointBudgetValue: String(state.hourlyPointTarget),
      soundOn: state.reminderMode === 'sound' || state.reminderMode === 'both',
      notifyOn: state.reminderMode === 'notification' || state.reminderMode === 'both',
      autoStart: state.autoStart,
    }
  }

  return {
    limitValue: settingsForm.querySelector('#limit-input').value,
    pointBudgetValue: settingsForm.querySelector('#point-budget-input').value,
    soundOn: settingsForm.querySelector('#alert-sound').checked,
    notifyOn: settingsForm.querySelector('#alert-notify').checked,
    autoStart: settingsForm.querySelector('#auto-start').checked,
  }
}

const isEditingSettings = () => {
  const settingsForm = app.querySelector('#settings-form')

  return Boolean(settingsForm && settingsForm.contains(document.activeElement))
}

const persist = () => {
  saveState({
    dailyLimitSeconds: state.dailyLimitSeconds,
    hourlyPointTarget: state.hourlyPointTarget,
    reminderMode: state.reminderMode,
    autoStart: state.autoStart,
    records: state.records,
    activeSessionStart: state.activeSessionStart,
    alertedForDate: state.alertedForDate,
  })
}

const clearAlarm = () => {
  state.alarmVisible = false
  setTitleAlarmActive(false)
}

const getResolvedRecords = (time = state.now) => {
  return resolveRecordsWithSession(state.records, state.activeSessionStart, time, state.hourlyPointTarget)
}

const persistElapsedTime = () => {
  if (!state.activeSessionStart) {
    return
  }

  state.records = resolveRecordsWithSession(state.records, state.activeSessionStart, Date.now(), state.hourlyPointTarget)
  state.activeSessionStart = null

  if (state.alertedForDate !== todayKey()) {
    state.statusMessage = 'Session stopped. Your daily total has been saved.'
  }

  persist()
}

const requestNotificationPermissionIfNeeded = async (previousReminderMode) => {
  const notificationEnvironment = getNotificationEnvironment()
  const wantsNotification = state.reminderMode === 'notification' || state.reminderMode === 'both'
  const hadNotificationMode = previousReminderMode === 'notification' || previousReminderMode === 'both'

  if (!wantsNotification || hadNotificationMode) {
    state.notificationPermission = notificationEnvironment.permission
    return
  }

  if (!notificationEnvironment.supported) {
    state.notificationPermission = notificationEnvironment.permission
    state.statusMessage = notificationEnvironment.message
    render()
    return
  }

  if (Notification.permission === 'granted') {
    state.notificationPermission = 'granted'
    state.statusMessage = 'Settings saved. Browser notifications are ready.'
    persist()
    render()
    return
  }

  let permission = Notification.permission

  if (permission === 'default') {
    permission = await Notification.requestPermission()
  }

  state.notificationPermission = permission
  if (permission === 'granted') {
    state.statusMessage = 'Settings saved. Browser notifications enabled.'
  } else {
    state.statusMessage = 'Settings saved. Browser notifications were not enabled.'
  }

  persist()
  render()
}

const buildShareSummary = () => {
  const now = Date.now()
  const currentDate = todayKey(now)
  const dailyLimitMs = state.dailyLimitSeconds === null ? null : state.dailyLimitSeconds * 1000
  const resolvedRecords = getResolvedRecords(now)
  const todayRecord = resolvedRecords.find((record) => record.date === currentDate)
  const todayTotalMs = todayRecord?.totalMs ?? 0
  const todayPointTarget = todayRecord?.pointTarget ?? state.hourlyPointTarget
  const dailyPointScore = calculateDailyPointScore(todayTotalMs, todayPointTarget)
  const remainingMs = dailyLimitMs === null ? null : Math.max(0, dailyLimitMs - todayTotalMs)
  const limitText =
    dailyLimitMs === null
      ? ' No limit set today.'
      : todayTotalMs >= dailyLimitMs
        ? ` I am ${formatDuration(todayTotalMs - dailyLimitMs)} over my ${formatDuration(dailyLimitMs)} limit.`
        : ` I have ${formatDuration(remainingMs)} left on a ${formatDuration(dailyLimitMs)} limit.`
  const pointsText =
    todayPointTarget > 0
      ? ` My Points Velocity is ${dailyPointScore === null ? '--' : formatAmount(dailyPointScore)} from ${formatDuration(todayTotalMs)} tracked against a ${formatAmount(todayPointTarget)} daily points budget.`
      : ''
  const shareUrl = typeof window !== 'undefined' ? window.location.href : ''
  const shareLead =
    dailyLimitMs === null
      ? `Reactor update: I logged ${formatDuration(todayTotalMs)} in free play today.`
      : todayTotalMs >= dailyLimitMs
        ? `Reactor warning: I pushed the core to ${formatDuration(todayTotalMs)} today.`
        : `Reactor update: I kept the core running for ${formatDuration(todayTotalMs)} today.`
  const shareMessage = `${shareLead}${limitText}${pointsText}`

  return {
    title: 'Reactor',
    text: shareUrl ? `${shareMessage}\n${shareUrl}` : shareMessage,
  }
}

const handleShareSummary = async () => {
  const shareSummary = buildShareSummary()

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share(shareSummary)
      state.statusMessage = 'Share sheet opened.'
      render()
      return
    } catch (error) {
      if (error?.name === 'AbortError') {
        state.statusMessage = 'Share cancelled.'
        render()
        return
      }
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(`${shareSummary.title}\n${shareSummary.text}`)
      state.statusMessage = 'Share summary copied to the clipboard.'
      render()
      return
    } catch {
      // Fall through to the unsupported message.
    }
  }

  state.statusMessage = 'Sharing is not available in this browser.'
  render()
}

const triggerLimitAlert = () => {
  if (state.dailyLimitSeconds === null) {
    return
  }

  const currentDate = todayKey(state.now)
  const todayRecord = getResolvedRecords(state.now).find((record) => record.date === currentDate)
  const todayTotalMs = todayRecord?.totalMs ?? 0
  const dailyLimitMs = state.dailyLimitSeconds * 1000

  if (!state.activeSessionStart || todayTotalMs < dailyLimitMs || state.alertedForDate === currentDate) {
    return
  }

  const notificationEnvironment = getNotificationEnvironment()
  let notificationSent = false

  if (state.reminderMode === 'sound' || state.reminderMode === 'both') {
    void playAlertTone()
  }

  if ((state.reminderMode === 'notification' || state.reminderMode === 'both') && notificationEnvironment.supported) {
    if (Notification.permission === 'granted') {
      try {
        const notification = new Notification('Time to stop', {
          body: 'You have reached your daily screen time budget.',
          tag: 'screen-budget-limit',
        })

        notificationSent = true
        window.setTimeout(() => notification.close(), 8000)
      } catch {
        notificationSent = false
      }
    }
  }

  state.notificationPermission = notificationEnvironment.permission
  state.alarmVisible = true
  setTitleAlarmActive(true)
  state.alertedForDate = currentDate
  state.statusMessage = notificationSent
    ? 'Daily limit reached. Browser notification sent.'
    : `Daily limit reached. ${notificationEnvironment.message || 'In-page alarm shown instead of a browser notification.'}`
  persist()
  safeRender()
}

const handleStartStop = () => {
  if (state.activeSessionStart) {
    clearAlarm()
    persistElapsedTime()
    render()
    return
  }

  const sessionStart = Date.now()
  const currentDate = todayKey(sessionStart)

  if (state.alertedForDate !== currentDate) {
    state.statusMessage = 'Tracking started. Keep this app open to receive reminders.'
  }

  void getAlertAudioContext()
  clearAlarm()
  state.activeSessionStart = sessionStart
  persist()
  render()
}

const handleResetToday = () => {
  const currentDate = todayKey(state.now)
  state.records = state.records.filter((record) => record.date !== currentDate)
  state.alertedForDate = null
  clearAlarm()

  if (state.activeSessionStart) {
    state.activeSessionStart = Date.now()
    state.statusMessage = 'Today was reset. The active session restarted from zero.'
  } else {
    state.statusMessage = 'Today was reset to zero.'
  }

  persist()
  render()
}

const handleDismissAlarm = () => {
  clearAlarm()
  state.statusMessage = 'Alarm dismissed. Tracking is still running.'
  render()
}

const handleToggleSettings = () => {
  state.settingsOpen = !state.settingsOpen
  render()
}

const handleCloseSettings = () => {
  if (!state.settingsOpen) {
    return
  }

  state.settingsOpen = false
  render()
}

const handleTitleSecret = () => {
  const now = Date.now()

  if (state.secretTapDeadline <= now) {
    state.secretTapCount = 0
  }

  state.secretTapCount += 1
  state.secretTapDeadline = now + EASTER_EGG_CLICK_WINDOW_MS

  if (state.secretTapCount < EASTER_EGG_CLICK_TARGET) {
    return
  }

  state.secretTapCount = 0
  state.secretTapDeadline = 0
  state.easterEggUntil = now + EASTER_EGG_DURATION_MS
  state.statusMessage = EASTER_EGG_STATUS_MESSAGE
  void playOverdriveBurst()
  render()
}

const handleResetAllData = () => {
  state.dailyLimitSeconds = null
  state.hourlyPointTarget = 0
  state.reminderMode = 'both'
  state.autoStart = false
  state.records = []
  state.activeSessionStart = null
  state.alertedForDate = null
  clearAlarm()
  window.localStorage.removeItem(STORAGE_KEY)
  state.statusMessage = 'All app data cleared. Browser notification permission stays managed by Safari.'
  render({ preserveDraft: false })
}

const applySettingsFromForm = async (todayTotalMs) => {
  const rawLimitValue = app.querySelector('#limit-input').value.trim()
  const parsedPointBudget = Number(app.querySelector('#point-budget-input').value)
  const previousReminderMode = state.reminderMode
  const soundOn = app.querySelector('#alert-sound').checked
  const notifyOn = app.querySelector('#alert-notify').checked

  state.dailyLimitSeconds = parseLimitInputValue(rawLimitValue)

  state.hourlyPointTarget = normalizePointValue(parsedPointBudget)
  state.reminderMode = soundOn && notifyOn ? 'both' : soundOn ? 'sound' : notifyOn ? 'notification' : 'silent'
  state.autoStart = app.querySelector('#auto-start').checked

  if (state.dailyLimitSeconds === null || todayTotalMs < state.dailyLimitSeconds * 1000) {
    clearAlarm()
  }

  state.statusMessage = 'Settings saved.'
  persist()
  render()
  await requestNotificationPermissionIfNeeded(previousReminderMode)
}

const updateLiveUi = () => {
  const root = app.querySelector('[data-ui="gauge-total"]')

  if (!root) {
    safeRender()
    return
  }

  const time = state.now
  const dailyLimitMs = state.dailyLimitSeconds === null ? null : state.dailyLimitSeconds * 1000
  const resolvedRecords = getResolvedRecords(time)
  const overdriveActive = isEasterEggActive(time)
  const overdriveSecondsLeft = getOverdriveSecondsLeft(time)
  const todayRecord = resolvedRecords.find((record) => record.date === todayKey(time))
  const todayTotalMs = todayRecord?.totalMs ?? 0
  const todayPointTarget = todayRecord?.pointTarget ?? state.hourlyPointTarget
  const dailyPointScore = calculateDailyPointScore(todayTotalMs, todayPointTarget)
  const remainingMs = dailyLimitMs === null ? null : Math.max(0, dailyLimitMs - todayTotalMs)
  const currentSessionMs = state.activeSessionStart ? Math.max(0, time - state.activeSessionStart) : 0
  const progressRatio = dailyLimitMs === null ? 0 : Math.min(todayTotalMs / dailyLimitMs, 1)
  const isOverLimit = dailyLimitMs === null ? false : todayTotalMs >= dailyLimitMs
  const trackRatio = dailyLimitMs === null ? Math.min(todayTotalMs / (4 * 60 * 60 * 1000), 1) : progressRatio
  const reactorState = getReactorStateMeta(dailyLimitMs, todayTotalMs, overdriveActive)
  const budgetMeta = getBudgetMeta({ dailyLimitMs, todayTotalMs, remainingMs, progressRatio, isOverLimit, trackRatio })
  const weeklyAverage = getRecentAverageMs(resolvedRecords, 7)
  const velocityValue = dailyPointScore === null ? '--' : formatAmount(dailyPointScore)
  const velocityDetail = todayPointTarget > 0 ? `Target ${formatAmount(todayPointTarget)} pts` : 'Set a points budget'

  const coreGauge = app.querySelector('[data-ui="core-gauge"]')
  coreGauge.className = `core-gauge core-gauge--${reactorState.tone}`
  coreGauge.style.setProperty('--gauge-progress', String(budgetMeta.fillPct))
  app.querySelector('[data-ui="gauge-total"]').textContent = formatDuration(todayTotalMs)
  app.querySelector('[data-ui="gauge-subline"]').textContent = budgetMeta.label
  app.querySelector('[data-ui="gauge-mode"]').textContent = reactorState.modeLabel
  app.querySelector('[data-ui="gauge-status"]').textContent = reactorState.caption
  app.querySelector('[data-ui="hero-card"]').className = `hero-card${overdriveActive ? ' hero-card--overdrive' : ''}`

  const overdriveBanner = app.querySelector('[data-ui="scene-overdrive-banner"]')
  overdriveBanner.className = `scene-overdrive-banner${overdriveActive ? ' is-live' : ''}`
  overdriveBanner.textContent = overdriveActive ? `${OVERDRIVE_BANNER_PREFIX} // ${overdriveSecondsLeft}s` : ''
  app.querySelector('[data-ui="scene-overdrive-sparks"]').className = `scene-overdrive-sparks${overdriveActive ? ' is-live' : ''}`

  app.querySelector('[data-ui="stat-session"]').textContent = formatDuration(currentSessionMs)
  app.querySelector('[data-ui="stat-velocity"]').textContent = velocityValue
  app.querySelector('[data-ui="stat-velocity-detail"]').textContent = velocityDetail
  app.querySelector('[data-ui="stat-average"]').textContent = formatDuration(weeklyAverage.averageMs)

  const orderedSummaries = [...resolvedRecords]
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 7)
  app.querySelector('[data-ui="history-list"]').innerHTML = renderHistory(orderedSummaries, dailyLimitMs)
}

const renderHistory = (summaries, dailyLimitMs) => {
  if (summaries.length === 0) {
    return '<div class="empty-state">No tracked days yet. Start a session to build your history.</div>'
  }

  const hasLimit = Number.isFinite(dailyLimitMs)
  const maxTotalMs = Math.max(...summaries.map((s) => s.totalMs), hasLimit ? dailyLimitMs : 0, 1)

  return summaries.map((summary) => {
    const ratio = summary.totalMs / maxTotalMs
    const limitRatio = hasLimit ? Math.min(summary.totalMs / dailyLimitMs, 1) : 0
    const isOver = hasLimit && summary.totalMs > dailyLimitMs
    const isClose = hasLimit && !isOver && limitRatio >= 0.85
    const tone = !hasLimit ? 'free' : isOver ? 'over' : isClose ? 'close' : 'clean'

    const stateLabel = { clean: 'Clean', close: 'Close', over: 'Over', free: 'Free' }[tone]
    const detailLabel = !hasLimit
      ? 'No cap'
      : isOver
        ? `+${formatDuration(summary.totalMs - dailyLimitMs)}`
        : `${formatDuration(Math.max(0, dailyLimitMs - summary.totalMs))} left`

    const pointTarget = normalizePointValue(summary.pointTarget)
    const pointScore = calculateDailyPointScore(summary.totalMs, pointTarget)
    const velocityBadge = pointScore !== null
      ? `<span class="hrow-velocity">${formatAmount(pointScore)}</span>`
      : ''

    return `
      <div class="hrow hrow--${tone}" style="--bar-w: ${ratio * 100}%">
        <div class="hrow-bar" aria-hidden="true"></div>
        <div class="hrow-content">
          <span class="hrow-date">${formatHistoryDate(summary.date)}</span>
          <span class="hrow-total time-value">${formatDuration(summary.totalMs)}</span>
          <span class="hrow-detail">${detailLabel}</span>
          <span class="hrow-state hrow-state--${tone}">${stateLabel}</span>
          ${velocityBadge}
        </div>
      </div>
    `
  }).join('')
}

function render(options = {}) {
  const { preserveDraft = true } = options

  state.now = Date.now()
  syncEasterEggState(state.now)
  state.notificationPermission = getNotificationEnvironment().permission
  const overdriveActive = isEasterEggActive(state.now)
  const overdriveSecondsLeft = getOverdriveSecondsLeft(state.now)
  const settingsDraft = preserveDraft
    ? getSettingsDraft()
    : {
        limitValue: formatLimitInputValue(state.dailyLimitSeconds),
        pointBudgetValue: String(state.hourlyPointTarget),
        soundOn: state.reminderMode === 'sound' || state.reminderMode === 'both',
        notifyOn: state.reminderMode === 'notification' || state.reminderMode === 'both',
        autoStart: state.autoStart,
      }
  const notificationEnvironment = getNotificationEnvironment()

  const dailyLimitMs = state.dailyLimitSeconds === null ? null : state.dailyLimitSeconds * 1000
  const resolvedRecords = getResolvedRecords(state.now)
  const todayRecord = resolvedRecords.find((record) => record.date === todayKey(state.now))
  const todayTotalMs = todayRecord?.totalMs ?? 0
  const todayPointTarget = todayRecord?.pointTarget ?? state.hourlyPointTarget
  const dailyPointScore = calculateDailyPointScore(todayTotalMs, todayPointTarget)
  const remainingMs = dailyLimitMs === null ? null : Math.max(0, dailyLimitMs - todayTotalMs)
  const currentSessionMs = state.activeSessionStart ? Math.max(0, state.now - state.activeSessionStart) : 0
  const progressRatio = dailyLimitMs === null ? 0 : Math.min(todayTotalMs / dailyLimitMs, 1)
  const isOverLimit = dailyLimitMs === null ? false : todayTotalMs >= dailyLimitMs
  const trackRatio = dailyLimitMs === null ? Math.min(todayTotalMs / (4 * 60 * 60 * 1000), 1) : progressRatio
  const reactorState = getReactorStateMeta(dailyLimitMs, todayTotalMs, overdriveActive)
  const summaries = [...resolvedRecords]
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 7)
  const budgetMeta = getBudgetMeta({ dailyLimitMs, todayTotalMs, remainingMs, progressRatio, isOverLimit, trackRatio })
  const weeklyAverage = getRecentAverageMs(resolvedRecords, 7)

  app.innerHTML = `
    <main class="shell">
      <header class="topbar">
        <div class="topbar-brand">
          <span class="brand-tag">CORE-16</span>
          <button class="brand-title" type="button" data-action="title-secret">Reactor</button>
        </div>
        <div class="topbar-actions">
          <button class="primary-button toggle-button ${state.activeSessionStart ? 'is-live' : ''}" data-action="toggle-tracking">${state.activeSessionStart ? '\u25A0 Stop' : '\u25B6 Start'}</button>
          <button class="icon-button" type="button" data-action="toggle-settings" aria-label="Open settings" aria-expanded="${state.settingsOpen ? 'true' : 'false'}">\u2699</button>
        </div>
      </header>

      <section class="hero-card${overdriveActive ? ' hero-card--overdrive' : ''}" data-ui="hero-card">
        <div class="hero-scanline"></div>
        <div class="reactor-stage">
          <div class="stage-topline">
            <span class="reactor-mode" data-ui="gauge-mode">${reactorState.modeLabel}</span>
          </div>

          <div class="core-gauge core-gauge--${reactorState.tone}" data-ui="core-gauge" style="--gauge-progress: ${budgetMeta.fillPct}">
            <div class="gauge-ring"></div>
            <div class="gauge-ticks" aria-hidden="true"></div>
            <div class="scene-overdrive-banner${overdriveActive ? ' is-live' : ''}" data-ui="scene-overdrive-banner">${overdriveActive ? `${OVERDRIVE_BANNER_PREFIX} // ${overdriveSecondsLeft}s` : ''}</div>
            <div class="scene-overdrive-sparks${overdriveActive ? ' is-live' : ''}" data-ui="scene-overdrive-sparks" aria-hidden="true">
              <span></span>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <div class="gauge-core">
              <span class="gauge-eyebrow">Today on screen</span>
              <strong class="gauge-total time-value" data-ui="gauge-total">${formatDuration(todayTotalMs)}</strong>
              <span class="gauge-subline" data-ui="gauge-subline">${budgetMeta.label}</span>
            </div>
          </div>

          <p class="reactor-readout" data-ui="gauge-status">${reactorState.caption}</p>
          <ul class="reactor-legend">
            <li class="legend-item legend-stable">Stable</li>
            <li class="legend-item legend-warning">Warning</li>
            <li class="legend-item legend-overload">Overload</li>
          </ul>
        </div>
        ${state.alarmVisible
          ? `<div class="alarm-banner" role="alert">
              <div class="alarm-copy">
                <strong>Limit breach.</strong>
                <span>${notificationEnvironment.message || 'The daily limit was reached.'}</span>
              </div>
              <button class="ghost-button alarm-button" type="button" data-action="dismiss-alarm">Dismiss alarm</button>
            </div>`
          : ''}
      </section>

      <section class="stat-row">
        <article class="stat-card ${state.activeSessionStart ? 'is-live-card' : ''}">
          <span class="stat-label">Live session</span>
          <strong class="stat-value time-value" data-ui="stat-session">${formatDuration(currentSessionMs)}</strong>
          <span class="stat-detail">${state.activeSessionStart ? `Started ${formatClockTime(state.activeSessionStart)}` : 'No active session'}</span>
        </article>

        <article class="stat-card accent">
          <span class="stat-label">Points Velocity</span>
          <strong class="stat-value" data-ui="stat-velocity">${dailyPointScore === null ? '--' : formatAmount(dailyPointScore)}</strong>
          <span class="stat-detail" data-ui="stat-velocity-detail">${todayPointTarget > 0 ? `Target ${formatAmount(todayPointTarget)} pts` : 'Set a points budget'}</span>
        </article>

        <article class="stat-card">
          <span class="stat-label">7-day average</span>
          <strong class="stat-value time-value" data-ui="stat-average">${formatDuration(weeklyAverage.averageMs)}</strong>
          <span class="stat-detail">${weeklyAverage.days === 0 ? 'No tracked days yet' : `Across ${weeklyAverage.days} ${weeklyAverage.days === 1 ? 'day' : 'days'}`}</span>
        </article>
      </section>

      <div class="quick-actions">
        <button class="ghost-button" type="button" data-action="share-summary">Share today</button>
        <button class="ghost-button" type="button" data-action="reset-today">Reset today</button>
      </div>

      <section class="panel history-panel">
        <div class="panel-heading">
          <h2>Run history</h2>
        </div>
        <div class="history-list" data-ui="history-list">${renderHistory(summaries, dailyLimitMs)}</div>
      </section>

      <footer class="shell-footer">&copy; jynthark-topes-83</footer>
    </main>

    <div class="drawer-overlay ${state.settingsOpen ? 'is-open' : ''}" data-action="close-settings"></div>
    <aside class="settings-drawer ${state.settingsOpen ? 'is-open' : ''}" data-ui="settings-drawer" aria-hidden="${state.settingsOpen ? 'false' : 'true'}">
      <div class="drawer-head">
        <div class="drawer-title">
          <span class="drawer-tag">Control deck</span>
          <h2>Reactor settings</h2>
        </div>
        <button class="icon-button" type="button" data-action="close-settings" aria-label="Close settings">\u2715</button>
      </div>

      <form class="stack settings-card" id="settings-form" novalidate>
        <div class="control-group">
          <div class="group-title">Budget</div>
          <label class="field">
            <span>Daily limit</span>
            <input id="limit-input" type="text" inputmode="text" value="${settingsDraft.limitValue}" placeholder="90 or 1:30" />
            <small class="field-hint">Empty for no limit. Numbers are minutes; use mm:ss for seconds.</small>
          </label>

          <label class="field">
            <span>Daily points target</span>
            <input id="point-budget-input" type="number" inputmode="decimal" step="any" value="${settingsDraft.pointBudgetValue}" placeholder="optional" />
          </label>
        </div>

        <div class="control-group">
          <div class="group-title">Alerts</div>
          <label class="toggle-row">
            <input id="alert-sound" type="checkbox" ${settingsDraft.soundOn ? 'checked' : ''} />
            <span class="toggle-copy"><strong>Sound</strong></span>
          </label>
          <label class="toggle-row">
            <input id="alert-notify" type="checkbox" ${settingsDraft.notifyOn ? 'checked' : ''} />
            <span class="toggle-copy"><strong>Notification</strong></span>
          </label>
          <label class="toggle-row">
            <input id="auto-start" type="checkbox" ${settingsDraft.autoStart ? 'checked' : ''} />
            <span class="toggle-copy"><strong>Auto-start on open</strong></span>
          </label>
        </div>

        <button class="ghost-button danger-button" type="button" data-action="reset-all-data">Reset all data</button>
      </form>

      <p class="drawer-comms">${notificationEnvironment.message}</p>
    </aside>
  `

  const titleSecret = app.querySelector('[data-action="title-secret"]')

  titleSecret.addEventListener('click', handleTitleSecret)
  app.querySelector('[data-action="toggle-tracking"]').addEventListener('click', handleStartStop)
  app.querySelector('[data-action="toggle-settings"]').addEventListener('click', handleToggleSettings)
  app.querySelectorAll('[data-action="close-settings"]').forEach((element) => {
    element.addEventListener('click', handleCloseSettings)
  })
  app.querySelector('[data-action="share-summary"]').addEventListener('click', () => {
    void handleShareSummary()
  })
  app.querySelector('[data-action="reset-today"]').addEventListener('click', handleResetToday)
  app.querySelector('[data-action="reset-all-data"]').addEventListener('click', handleResetAllData)
  if (state.alarmVisible) {
    app.querySelector('[data-action="dismiss-alarm"]').addEventListener('click', handleDismissAlarm)
  }
  app.querySelector('#settings-form').addEventListener('change', () => {
    void applySettingsFromForm(todayTotalMs)
  })
}

window.addEventListener('beforeunload', () => {
  if (!state.activeSessionStart) {
    clearReloadResume()
    persist()
    return
  }

  const unloadTime = Date.now()
  const resolved = resolveRecordsWithSession(state.records, state.activeSessionStart, unloadTime, state.hourlyPointTarget)

  window.sessionStorage.setItem(
    RELOAD_RESUME_KEY,
    JSON.stringify({
      resumeStart: unloadTime,
    }),
  )

  saveState({
    dailyLimitSeconds: state.dailyLimitSeconds,
    hourlyPointTarget: state.hourlyPointTarget,
    reminderMode: state.reminderMode,
    autoStart: state.autoStart,
    records: resolved,
    activeSessionStart: null,
    alertedForDate: state.alertedForDate,
  })
})

window.addEventListener('pageshow', () => {
  safeRender()
})

safeRender()
startRefreshTimer()

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => {
      console.warn('Reactor service worker registration failed.', error)
    })
  })
}