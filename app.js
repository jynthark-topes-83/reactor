const STORAGE_KEY = 'screen-budget-state'
const RELOAD_RESUME_KEY = 'screen-budget-reload-resume'
const DEFAULT_LIMIT_MINUTES = 180
const HOUR_IN_MS = 60 * 60 * 1000
const WORKDAY_HOURS = 8
const WORKDAY_MS = WORKDAY_HOURS * HOUR_IN_MS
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

const REACTOR_CELL_COUNT = 18
const REACTOR_CELL_WIDTH = 12
const REACTOR_CELLS_LEFT_OFFSET = 22
const REACTOR_CORE_SIZE = 46
const REACTOR_CORE_RIGHT_OFFSET = 22
const REACTOR_PULSE_SIZE = 24

const getReactorPulseLeft = (trackRatio) => {
  const clampedRatio = Math.max(0, Math.min(trackRatio, 1))
  const pulseStart = REACTOR_CELLS_LEFT_OFFSET + (REACTOR_CELL_WIDTH / 2) - (REACTOR_PULSE_SIZE / 2)
  const pulseEndOffset = REACTOR_CORE_RIGHT_OFFSET + (REACTOR_CORE_SIZE / 2) + (REACTOR_PULSE_SIZE / 2)
  const travelOffset = pulseStart + pulseEndOffset

  return `calc(${pulseStart}px + ${clampedRatio * 100}% - ${clampedRatio * travelOffset}px)`
}

const renderReactorCells = (trackRatio) => {
  const chargedCells = Math.max(0, Math.min(REACTOR_CELL_COUNT, Math.round(trackRatio * REACTOR_CELL_COUNT)))

  return Array.from({ length: REACTOR_CELL_COUNT }, (_, index) => {
    const classes = ['reactor-cell']

    if (index < chargedCells) {
      classes.push('is-charged')
    }

    if (index === chargedCells && chargedCells < REACTOR_CELL_COUNT) {
      classes.push('is-live')
    }

    if (index >= REACTOR_CELL_COUNT - 3) {
      classes.push('is-core-band')
    }

    return `<span class="${classes.join(' ')}"></span>`
  }).join('')
}

const getReactorStateMeta = (dailyLimitMs, todayTotalMs, isOverdrive = false) => {
  if (isOverdrive) {
    return {
      sceneClass: 'reactor-state--overload reactor-state--overdrive',
      modeLabel: 'Overdrive',
      statusLine: 'Reactor status: overdrive',
      caption: 'Hidden overdrive engaged. The core is running hot for a short burst.',
    }
  }

  if (dailyLimitMs === null) {
    return {
      sceneClass: 'reactor-state--idle',
      modeLabel: 'Idle Core',
      statusLine: 'Reactor status: idle',
      caption: 'Reactor idle. The core stays cool while you run free.',
    }
  }

  const loadRatio = dailyLimitMs <= 0 ? 0 : todayTotalMs / dailyLimitMs

  if (loadRatio >= 1) {
    return {
      sceneClass: 'reactor-state--overload',
      modeLabel: 'Core Trip',
      statusLine: 'Reactor status: overload',
      caption: 'Reactor overload. The core has crossed the limit and the alarm should trip.',
    }
  }

  if (loadRatio >= 0.85) {
    return {
      sceneClass: 'reactor-state--warning',
      modeLabel: 'High Load',
      statusLine: 'Reactor status: warning',
      caption: 'Reactor load is rising fast. The core is entering the warning band.',
    }
  }

  return {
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
    const notification = new Notification('Screen Budget test', {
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
        parsed.reminderMode === 'both'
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
    document.title = showAlertTitle ? 'TIME TO STOP - Screen Budget' : baseDocumentTitle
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
        <p class="boot-label">Screen Budget</p>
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
    console.error('Screen Budget render failed.', error)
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
      reminderMode: state.reminderMode,
      autoStart: state.autoStart,
    }
  }

  return {
    limitValue: settingsForm.querySelector('#limit-input').value,
    pointBudgetValue: settingsForm.querySelector('#point-budget-input').value,
    reminderMode: settingsForm.querySelector('#reminder-mode').value,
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
    title: 'My Screen Budget',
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
      await navigator.clipboard.writeText(
        `${shareSummary.title}\n${shareSummary.text}${shareSummary.url ? `\n${shareSummary.url}` : ''}`,
      )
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

const handleClearSettings = () => {
  state.dailyLimitSeconds = null
  state.hourlyPointTarget = 0
  state.reminderMode = 'both'
  state.autoStart = false
  state.alertedForDate = null
  clearAlarm()
  state.statusMessage = 'Settings cleared. History stayed intact.'
  persist()
  render({ preserveDraft: false })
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

  state.dailyLimitSeconds = parseLimitInputValue(rawLimitValue)

  state.hourlyPointTarget = normalizePointValue(parsedPointBudget)
  state.reminderMode = app.querySelector('#reminder-mode').value
  state.autoStart = app.querySelector('#auto-start').checked

  if (state.dailyLimitSeconds === null || todayTotalMs < state.dailyLimitSeconds * 1000) {
    clearAlarm()
  }

  state.statusMessage = 'Settings saved.'
  persist()
  render()
  await requestNotificationPermissionIfNeeded(previousReminderMode)
}

const getStatusMeta = () => {
  const message = state.statusMessage.toLowerCase()

  if (isEasterEggActive(state.now)) {
    return {
      label: 'Core breach',
      tone: 'overdrive',
    }
  }

  if (state.alarmVisible || message.includes('reached') || message.includes('warning')) {
    return {
      label: 'Boss warning',
      tone: 'warning',
    }
  }

  if (message.includes('did not') || message.includes('not enabled') || message.includes('could not')) {
    return {
      label: 'Needs attention',
      tone: 'warning',
    }
  }

  if (state.activeSessionStart) {
    return {
      label: 'Live tracking',
      tone: 'live',
    }
  }

  if (
    message.includes('saved') ||
    message.includes('enabled') ||
    message.includes('sent') ||
    message.includes('played') ||
    message.includes('share sheet') ||
    message.includes('copied') ||
    message.includes('cleared') ||
    message.includes('stopped') ||
    message.includes('dismissed')
  ) {
    return {
      label: 'Checkpoint saved',
      tone: 'success',
    }
  }

  return {
    label: 'Control room',
    tone: 'info',
  }
}

const updateLiveUi = () => {
  const root = app.querySelector('[data-ui="current-run-value"]')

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
  const reactorCells = renderReactorCells(trackRatio)
  const reactorState = getReactorStateMeta(dailyLimitMs, todayTotalMs, overdriveActive)
  const statusMeta = getStatusMeta()
  const currentRunDetail = dailyLimitMs === null
    ? 'Free mode active. No stop threshold.'
    : isOverLimit
      ? `${formatDuration(todayTotalMs - dailyLimitMs)} over limit`
      : `${formatDuration(remainingMs)} left today`
  const heroPointRateValue = dailyPointScore === null ? '--' : formatAmount(dailyPointScore)
  const pointSummaryValue = dailyPointScore === null ? '--' : formatAmount(dailyPointScore)
  const pointSummaryDetail = todayPointTarget > 0
    ? `${formatAmount(todayPointTarget)} daily points divided by ${formatDuration(todayTotalMs)} tracked time.`
    : 'Set your daily points budget to start scoring.'

  app.querySelector('[data-ui="hero-run-time"]').textContent = formatDuration(todayTotalMs)
  app.querySelector('[data-ui="hero-point-rate"]').textContent = heroPointRateValue
  app.querySelector('[data-ui="hero-card"]').className = `hero-card${overdriveActive ? ' hero-card--overdrive' : ''}`
  app.querySelector('[data-ui="reactor-cells"]').innerHTML = reactorCells
  app.querySelector('[data-ui="reactor-pulse"]').style.left = getReactorPulseLeft(trackRatio)
  app.querySelector('[data-ui="scene-track"]').className = `scene-track ${reactorState.sceneClass}`
  app.querySelector('[data-ui="reactor-mode-label"]').textContent = reactorState.modeLabel
  app.querySelector('[data-ui="scene-caption"]').textContent = reactorState.caption
  app.querySelector('[data-ui="reactor-status-line"]').textContent = reactorState.statusLine
  app.querySelector('[data-ui="scene-overdrive-banner"]').className = `scene-overdrive-banner${overdriveActive ? ' is-live' : ''}`
  app.querySelector('[data-ui="scene-overdrive-banner"]').textContent = overdriveActive ? `${OVERDRIVE_BANNER_PREFIX} // ${overdriveSecondsLeft}s` : ''
  app.querySelector('[data-ui="scene-overdrive-sparks"]').className = `scene-overdrive-sparks${overdriveActive ? ' is-live' : ''}`
  app.querySelector('[data-ui="current-run-value"]').textContent = formatDuration(todayTotalMs)
  app.querySelector('[data-ui="current-run-detail"]').textContent = currentRunDetail
  app.querySelector('[data-ui="live-mission-value"]').textContent = formatDuration(currentSessionMs)
  app.querySelector('[data-ui="point-total-value"]').textContent = pointSummaryValue
  app.querySelector('[data-ui="point-total-detail"]').textContent = pointSummaryDetail
  app.querySelector('[data-ui="status-panel"]').className = `status-panel is-${statusMeta.tone}`
  app.querySelector('[data-ui="status-label"]').textContent = statusMeta.label
  app.querySelector('[data-ui="status-copy"]').textContent = state.statusMessage
  app.querySelector('[data-ui="history-list"]').innerHTML = renderHistory(
    [...resolvedRecords].sort((left, right) => right.date.localeCompare(left.date)).slice(0, 7),
    dailyLimitMs,
  )
}

const renderHistory = (summaries, dailyLimitMs) => {
  if (summaries.length === 0) {
    return '<div class="empty-state">No tracked days yet. Start a session to build your history.</div>'
  }

  const hasLimit = Number.isFinite(dailyLimitMs)
  const maxTotalMs = Math.max(...summaries.map((summary) => summary.totalMs), 1)
  const scaleMax = hasLimit ? dailyLimitMs : maxTotalMs

  return summaries
    .map((summary) => {
      const width = Math.min(summary.totalMs / scaleMax, 1)
      const isOver = hasLimit && summary.totalMs > dailyLimitMs
      const isClose = hasLimit && !isOver && width >= 0.85
      const toneClass = hasLimit ? (isOver ? 'is-over' : isClose ? 'is-close' : 'is-clean') : 'is-free'
      const stateLabel = hasLimit ? (isOver ? 'Over' : isClose ? 'Close' : 'Clean') : 'Free'
      const detailLabel = hasLimit
        ? isOver
          ? `Over by ${formatDuration(summary.totalMs - dailyLimitMs)}`
          : `${formatDuration(Math.max(0, dailyLimitMs - summary.totalMs))} spare`
        : 'No cap active'
      const pointTarget = normalizePointValue(summary.pointTarget)
      const pointScore = calculateDailyPointScore(summary.totalMs, pointTarget)
      const pointLabel = pointScore === null ? 'No Points Velocity yet' : `${formatAmount(pointScore)} Points Velocity`

      return `
        <div class="history-row ${toneClass}">
          <div class="history-summary">
            <div class="history-date">${summary.date}</div>
            <div class="history-total time-value">${formatDuration(summary.totalMs)}</div>
            <div class="history-points">${pointLabel}</div>
          </div>
          <div class="history-progress">
            <div class="history-bar">
              <div class="history-fill ${toneClass}" style="width: ${width * 100}%"></div>
            </div>
            <div class="history-state">${detailLabel}</div>
          </div>
          <div class="history-overage">${stateLabel}</div>
        </div>
      `
    })
    .join('')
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
        reminderMode: state.reminderMode,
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
  const reactorCells = renderReactorCells(trackRatio)
  const reactorState = getReactorStateMeta(dailyLimitMs, todayTotalMs, overdriveActive)
  const summaries = [...resolvedRecords]
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 7)
  const statusMeta = getStatusMeta()
  const heroActionNote = state.activeSessionStart
    ? 'Live run active. The mission card updates every second.'
    : 'Set a rule below or jump in with free play.'

  app.innerHTML = `
    <main class="shell">
      <section class="hero-card${overdriveActive ? ' hero-card--overdrive' : ''}" data-ui="hero-card">
        <div class="hero-scanline"></div>
        <div class="hero-layout">
          <div class="hero-copyblock stage-panel">
            <div class="eyebrow">Player One</div>
            <button class="stage-kicker stage-kicker--secret" type="button" data-action="title-secret">Screen Budget</button>
            <h1>Keep the core under control.</h1>
            <p class="hero-copy">
              Run your screen time like a control room. Set the limit, watch the load, and see what your on-screen hours are really costing you.
            </p>
            <div class="hero-chip-row hud-strip">
              <div class="pixel-chip score-chip">
                <span class="chip-label">Run Time</span>
                <strong class="time-value" data-ui="hero-run-time">${formatDuration(todayTotalMs)}</strong>
              </div>
              <div class="pixel-chip score-chip">
                <span class="chip-label">Points Velocity</span>
                <strong data-ui="hero-point-rate">${dailyPointScore === null ? '--' : formatAmount(dailyPointScore)}</strong>
              </div>
              <div class="pixel-chip score-chip">
                <span class="chip-label">Mode</span>
                <strong>${state.dailyLimitSeconds === null ? 'Free Play' : 'Core Limit'}</strong>
              </div>
            </div>
            <div class="hero-actions">
              <button class="primary-button primary-button--hero ${state.activeSessionStart ? 'is-live' : ''}" data-action="toggle-tracking">${state.activeSessionStart ? 'Stop tracking' : 'Start tracking'}</button>
              <button class="ghost-button" type="button" data-action="share-summary">Share today</button>
              <button class="ghost-button" data-action="reset-today">Reset today</button>
            </div>
            <p class="hero-action-note">${heroActionNote}</p>
          </div>
          <div class="hero-scene arcade-scene" aria-hidden="true">
            <div class="scene-header">
              <span class="scene-reactor-label">CORE-16</span>
              <span class="scene-mode-label" data-ui="reactor-mode-label">${reactorState.modeLabel}</span>
            </div>
            <p class="scene-status-line" data-ui="reactor-status-line">${reactorState.statusLine}</p>
            <div class="scene-track ${reactorState.sceneClass}" data-ui="scene-track">
              <div class="scene-overdrive-banner${overdriveActive ? ' is-live' : ''}" data-ui="scene-overdrive-banner">${overdriveActive ? `${OVERDRIVE_BANNER_PREFIX} // ${overdriveSecondsLeft}s` : ''}</div>
              <div class="scene-overdrive-sparks${overdriveActive ? ' is-live' : ''}" data-ui="scene-overdrive-sparks" aria-hidden="true">
                <span></span>
                <span></span>
                <span></span>
                <span></span>
              </div>
              <div class="reactor-cells" data-ui="reactor-cells">${reactorCells}</div>
              <div class="reactor-pulse" data-ui="reactor-pulse" style="left: ${getReactorPulseLeft(trackRatio)}"></div>
              <div class="reactor-core"></div>
              <div class="reactor-ring reactor-ring--outer"></div>
              <div class="reactor-ring reactor-ring--inner"></div>
            </div>
            <div class="scene-floor"></div>
            <div class="scene-caption" data-ui="scene-caption">${reactorState.caption}</div>
          </div>
        </div>
        ${state.alarmVisible
          ? `<div class="alarm-banner" role="alert">
              <div class="alarm-copy">
                <strong>Boss warning.</strong>
                <span>${notificationEnvironment.message || 'The daily limit was reached.'}</span>
              </div>
              <button class="ghost-button alarm-button" type="button" data-action="dismiss-alarm">Dismiss alarm</button>
            </div>`
          : ''}
        <div class="status-panel is-${statusMeta.tone}" data-ui="status-panel" role="status" aria-live="polite">
          <span class="status-label" data-ui="status-label">${statusMeta.label}</span>
          <p class="status-copy" data-ui="status-copy">${state.statusMessage}</p>
        </div>
      </section>

      <section class="dashboard-grid hud-grid">
        <article class="metric-card featured">
          <div class="metric-label">Current run</div>
          <div class="metric-value time-value" data-ui="current-run-value">${formatDuration(todayTotalMs)}</div>
          <div class="metric-detail" data-ui="current-run-detail">${dailyLimitMs === null
            ? 'Free mode active. No stop threshold.'
            : isOverLimit
              ? `${formatDuration(todayTotalMs - dailyLimitMs)} over limit`
              : `${formatDuration(remainingMs)} left today`
          }</div>
        </article>

        <article class="metric-card ${state.activeSessionStart ? 'is-live-card' : ''}">
          <div class="metric-label">Live mission</div>
          <div class="metric-value time-value" data-ui="live-mission-value">${formatDuration(currentSessionMs)}</div>
          <div class="metric-detail">Started at ${formatClockTime(state.activeSessionStart)}</div>
        </article>

        <article class="metric-card">
          <div class="metric-label">Rule set</div>
          <div class="metric-value ${state.dailyLimitSeconds === null ? '' : 'time-value'}">${state.dailyLimitSeconds === null ? 'Free' : formatDuration(state.dailyLimitSeconds * 1000)}</div>
          <div class="metric-detail">${state.dailyLimitSeconds === null ? 'Alerts are disabled until you set a limit.' : 'Set the limit that should trigger your stop reminder.'}</div>
        </article>

        <article class="metric-card accent-card">
          <div class="metric-label">Points Velocity</div>
          <div class="metric-value" data-ui="point-total-value">${dailyPointScore === null ? '--' : formatAmount(dailyPointScore)}</div>
          <div class="metric-detail" data-ui="point-total-detail">${
            todayPointTarget > 0
              ? `${formatAmount(todayPointTarget)} daily points divided by ${formatDuration(todayTotalMs)} tracked time.`
              : 'Set your daily points budget to start generating Points Velocity.'
          }</div>
        </article>
      </section>

      <section class="content-grid">
        <article class="panel">
          <div class="panel-heading">
            <h2>Control deck</h2>
            <p>Set the rules, share a run snapshot, and keep startup simple.</p>
          </div>

          <div class="controls-grid">
            <form class="stack settings-card" id="settings-form" novalidate>
              <div class="control-group">
                <div class="group-title">Daily points budget</div>
                <label class="field">
                  <span>Time cap</span>
                  <input id="limit-input" type="text" inputmode="text" value="${settingsDraft.limitValue}" placeholder="90 or 1:30" />
                  <small class="field-hint">Leave empty for free play. Plain numbers are minutes; use mm:ss or hh:mm:ss for seconds.</small>
                </label>

                <label class="field">
                  <span>Daily points budget</span>
                  <input id="point-budget-input" type="number" inputmode="decimal" step="any" value="${settingsDraft.pointBudgetValue}" />
                  <small class="field-hint">Set your daily points budget. The app divides it by your tracked time, so less screen time gives you a higher score.</small>
                </label>
              </div>

              <div class="control-group">
                <div class="group-title">Alert system</div>
                <label class="field">
                  <span>Warning mode</span>
                  <select id="reminder-mode">
                    <option value="both" ${settingsDraft.reminderMode === 'both' ? 'selected' : ''}>Sound and notification</option>
                    <option value="sound" ${settingsDraft.reminderMode === 'sound' ? 'selected' : ''}>Sound only</option>
                    <option value="notification" ${settingsDraft.reminderMode === 'notification' ? 'selected' : ''}>Notification only</option>
                  </select>
                </label>

                <label class="toggle-row">
                  <input id="auto-start" type="checkbox" ${settingsDraft.autoStart ? 'checked' : ''} />
                  <span class="toggle-copy">
                    <strong>Auto-start mission</strong>
                    <small>Begin timing as soon as the page opens.</small>
                  </span>
                </label>
              </div>

              <div class="button-row">
                <button class="ghost-button" type="button" data-action="clear-settings">Clear settings</button>
                <button class="ghost-button danger-button" type="button" data-action="reset-all-data">Reset all data</button>
              </div>
            </form>

            <div class="notes-column">
              <div class="notes-heading">
                <span class="notes-label">Quick reads</span>
                <p>Keep the extras visible without pulling focus from the controls.</p>
              </div>
              <div class="note-box note-box--status">
                <strong>Comms</strong>
                <span>${notificationEnvironment.label}</span>
                <small>${notificationEnvironment.message}</small>
              </div>
              <div class="note-box note-box--tip">
                <strong>Quick tip</strong>
                <span>Leave the limit empty for free play. Use mm:ss when you want a second-accurate cap, then switch the warning mode to include notifications if you want browser popups.</span>
              </div>
              <div class="note-box subdued">
                <strong>Privacy</strong>
                <span>This browser tab tracks only while it stays open. Full device-wide tracking would need a native desktop companion.</span>
              </div>
            </div>
          </div>
        </article>

        <article class="panel">
          <div class="panel-heading">
            <h2>Run history</h2>
            <p>Compare how your Points Velocity changes against actual screen time.</p>
          </div>

          <div class="history-list" data-ui="history-list">${renderHistory(summaries, dailyLimitMs)}</div>
        </article>
      </section>

      <footer class="shell-footer">&copy; jynthark-topes-83</footer>
    </main>
  `

  const titleSecret = app.querySelector('[data-action="title-secret"]')

  titleSecret.addEventListener('click', handleTitleSecret)
  app.querySelector('[data-action="toggle-tracking"]').addEventListener('click', handleStartStop)
  app.querySelector('[data-action="share-summary"]').addEventListener('click', () => {
    void handleShareSummary()
  })
  app.querySelector('[data-action="reset-today"]').addEventListener('click', handleResetToday)
  app.querySelector('[data-action="clear-settings"]').addEventListener('click', handleClearSettings)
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