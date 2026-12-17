import { useState, useEffect } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import DatePicker from 'react-datepicker'
import 'react-datepicker/dist/react-datepicker.css'
import { format, addDays } from 'date-fns'
import toast from 'react-hot-toast'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import { api } from '../utils/api'

const DURATIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const START_HOUR = 0
const END_HOUR = 23

// ₱200/hr up to and including the 5-6pm slot, ₱250/hr from 6pm onwards
const RATE_BEFORE_6PM = 200
const RATE_FROM_6PM = 250

function timeLabel(h) {
  const hh = h % 24
  const ap = hh < 12 ? 'AM' : 'PM'
  const d = hh === 0 ? 12 : hh > 12 ? hh - 12 : hh
  return `${d}:00 ${ap}`
}

function hourlyRate(h) {
  return (h % 24) < 18 ? RATE_BEFORE_6PM : RATE_FROM_6PM
}

function computeTotal(startHour, duration) {
  let total = 0
  for (let i = 0; i < duration; i++) total += hourlyRate(startHour + i)
  return total
}

const GRAD = {
  'court-1': 'from-brand-pink to-brand-pink-dark',
  'court-2': 'from-brand-navy to-brand-navy-light',
  'court-3': 'from-brand-lime-dark to-green-600',
}

export default function Booking() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const preselect = searchParams.get('court')

  const [courts, setCourts] = useState([])
  const [selectedIds, setSelectedIds] = useState([])
  const [multiCourtEnabled, setMultiCourtEnabled] = useState(false)
  const [multiCourtChecking, setMultiCourtChecking] = useState(true)
  const selectedCourts = courts.filter((c) => selectedIds.includes(c.id))
  const [date, setDate] = useState(addDays(new Date(), 1))
  const [hour, setHour] = useState(null)
  const [duration, setDuration] = useState(1)
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [availability, setAvailability] = useState({ date: '', slots: {} })
  const [form, setForm] = useState({ customerName: '', customerEmail: '', customerPhone: '', notes: '' })
  const [agreedToPolicy, setAgreedToPolicy] = useState(false)
  const [bookingsOpen, setBookingsOpen] = useState(true)
  const [closedMessage, setClosedMessage] = useState('')
  const [closedPeriods, setClosedPeriods] = useState([])

  const refreshClosureStatus = () => {
    api.get('/settings/booking-status').then((data) => {
      setBookingsOpen(data.bookingsOpen)
      setClosedMessage(data.closedMessage || '')
    }).catch(() => {})
    api.get('/settings/closed-periods').then(setClosedPeriods).catch(() => {})
  }

  useEffect(() => {
    document.title = "Book a Court — Net N' Paddle"
    api.get('/courts/').then((data) => {
      // These three courts are covered, even if an older API deployment still reports the old type.
      const updatedCourts = data.map((c) =>
        Object.prototype.hasOwnProperty.call(GRAD, c.id) ? { ...c, type: 'Covered Court' } : c
      )
      setCourts(updatedCourts)
      if (preselect) {
        const found = updatedCourts.find((c) => c.id === preselect)
        if (found) setSelectedIds([found.id])
      }
    })
    refreshClosureStatus()
  }, [preselect])

  const checkMultiCourtService = () => {
    setMultiCourtChecking(true)
    api.get('/bookings/multi-court/capabilities')
      .then((d) => setMultiCourtEnabled(d?.enabled === true))
      .catch(() => setMultiCourtEnabled(false))
      .finally(() => setMultiCourtChecking(false))
  }

  useEffect(() => { checkMultiCourtService() }, [])

  useEffect(() => {
    if (multiCourtEnabled) return
    const retry = setInterval(checkMultiCourtService, 15000)
    window.addEventListener('focus', checkMultiCourtService)
    return () => { clearInterval(retry); window.removeEventListener('focus', checkMultiCourtService) }
  }, [multiCourtEnabled])

  // Re-check closure status whenever the tab regains focus, so a tab left open
  // doesn't keep showing stale availability after an admin closes dates elsewhere.
  useEffect(() => {
    const onFocus = () => refreshClosureStatus()
    const onVisibilityChange = () => { if (!document.hidden) onFocus() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  const periodsForDate = (dateStr) => closedPeriods.filter((p) => dateStr >= p.startDate && dateStr <= p.endDate)

  // Whole-day closure covering EVERY court — blocks the entire page
  const getDateClosedReason = (dateStr) => {
    const period = periodsForDate(dateStr).find((p) => !p.courtId && (!p.startTime || !p.endTime))
    return period ? (period.reason || 'Closed') : null
  }

  // Per-hour, per-court closure — a closure with no courtId applies to every court
  const getHourClosedReason = (dateStr, h, courtId) => {
    for (const p of periodsForDate(dateStr)) {
      if (p.courtId && p.courtId !== courtId) continue
      if (!p.startTime || !p.endTime) return p.reason || 'Closed'
      const startHour = parseInt(p.startTime)
      const endHour = parseInt(p.endTime)
      if (h >= startHour && h < endHour) return p.reason || 'Closed'
    }
    return null
  }

  const selectedDateStr = format(date, 'yyyy-MM-dd')
  const dateClosedReason = getDateClosedReason(selectedDateStr)
  const effectivelyClosed = !bookingsOpen || !!dateClosedReason
  const closedBannerMessage = !bookingsOpen ? closedMessage : dateClosedReason
  // Closures that don't block the whole page — court-specific and/or time-limited
  const partialClosures = bookingsOpen && !dateClosedReason ? periodsForDate(selectedDateStr) : []

  useEffect(() => {
    if (!courts.length || !date) return
    let active = true
    setLoadingSlots(true)
    const dateStr = format(date, 'yyyy-MM-dd')
    Promise.all(courts.map((c) =>
      api.get(`/bookings/availability?courtId=${c.id}&date=${dateStr}`)
        .then((d) => [c.id, d.bookedSlots || []])
        .catch(() => [c.id, null])
    )).then((entries) => {
      if (active) {
        setAvailability({ date: dateStr, slots: Object.fromEntries(entries) })
        setLoadingSlots(false)
      }
    })
    return () => { active = false }
  }, [courts, date])

  const allCourtsSlots = availability.date === selectedDateStr ? availability.slots : {}
  const isAvail = (h) => {
    if (!selectedCourts.length || loadingSlots || h + duration > 24) return false
    return selectedCourts.every((c) => {
      const slots = allCourtsSlots[c.id]
      if (!Array.isArray(slots)) return false
      for (let i = 0; i < duration; i++) {
        if (slots.includes(h + i) || getHourClosedReason(selectedDateStr, h + i, c.id)) return false
      }
      return true
    })
  }

  const perCourtTotal = hour !== null ? computeTotal(hour, duration) : 0
  const total = perCourtTotal * selectedCourts.length
  const rates = hour !== null ? Array.from({ length: duration }, (_, i) => hourlyRate(hour + i)) : []
  const rateLabel = rates.length === 0
    ? (selectedCourts.length ? `₱${RATE_BEFORE_6PM}–${RATE_FROM_6PM}/hr` : '—')
    : (new Set(rates).size === 1 ? `₱${rates[0]}/hr` : `₱${Math.min(...rates)}–${Math.max(...rates)}/hr`)

  const toggleCourt = (id) => {
    setSelectedIds((prev) => prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id])
    setHour(null)
  }

  const handleProceed = () => {
    if (effectivelyClosed) return toast.error(closedBannerMessage || 'Bookings are temporarily closed')
    if (!selectedCourts.length) return toast.error('Please select at least one court')
    if (selectedCourts.length > 1 && !multiCourtEnabled) return toast.error('Multi-court checkout is temporarily unavailable. Please retry the connection.')
    if (hour === null) return toast.error('Please select a time slot')
    if (!isAvail(hour)) return toast.error('That time is not available for all selected courts')
    if (!form.customerName.trim()) return toast.error('Please enter your name')
    if (!form.customerPhone.trim()) return toast.error('Please enter your phone number')
    if (!agreedToPolicy) return toast.error('Please agree to the Court Booking Policy')

    const booking = {
      courtId: selectedCourts[0].id,
      courtIds: selectedCourts.map((c) => c.id),
      courtName: selectedCourts.map((c) => c.name).join(', ') + ' — ' + selectedCourts[0].type,
      ...(selectedCourts.length > 1 ? { checkoutId: crypto.randomUUID() } : {}),
      date: format(date, 'yyyy-MM-dd'),
      timeStart: `${String(hour).padStart(2, '0')}:00`,
      duration,
      pricePerHour: Math.round(perCourtTotal / duration),
      rateLabel,
      totalAmount: total,
      ...form,
    }
    sessionStorage.setItem('pendingBooking', JSON.stringify(booking))
    navigate('/payment')
  }

  return (
    <>
      <Navbar />
      <div className="min-h-screen bg-gray-50 pt-20">
        <div className="hero-gradient py-12 text-center">
          <h1 className="text-3xl md:text-4xl font-black text-white">Book a Court</h1>
          <p className="text-white/70 mt-2">Complete the form below to reserve your slot</p>
        </div>

        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          {!bookingsOpen && (
            <div className="mb-6 bg-red-50 border-2 border-red-200 rounded-2xl p-5 text-center">
              <p className="font-black text-red-600 text-lg">Bookings Are Currently Closed</p>
              <p className="text-red-500 text-sm mt-1">{closedMessage || "We're not accepting new bookings right now. Please check back later."}</p>
            </div>
          )}
          {bookingsOpen && dateClosedReason && (
            <div className="mb-6 bg-red-50 border-2 border-red-200 rounded-2xl p-5 text-center">
              <p className="font-black text-red-600 text-lg">{format(date, 'MMMM d, yyyy')} Is Closed</p>
              <p className="text-red-500 text-sm mt-1">{dateClosedReason}. Please pick a different date.</p>
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">

              {/* Step 1 */}
              <div className="card p-6">
                <div className="flex items-center gap-3 mb-6">
                  <div className="w-8 h-8 rounded-full bg-brand-pink text-white flex items-center justify-center font-bold text-sm">1</div>
                  <h2 className="font-bold text-brand-navy text-xl">Select Courts</h2>
                </div>
                <div className="mb-5 rounded-xl border border-brand-pink/30 bg-brand-pink-light/40 p-4">
                  <div className="flex items-start gap-3">
                    <svg aria-hidden="true" className="w-6 h-6 shrink-0 text-brand-pink mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="7" height="7" rx="2" />
                      <rect x="14" y="3" width="7" height="7" rx="2" />
                      <rect x="3" y="14" width="7" height="7" rx="2" />
                      <path d="m14 17 2.5 2.5L21 15" />
                    </svg>
                    <div>
                      <p className="font-bold text-brand-navy">You can select multiple courts!</p>
                      <p className="text-sm text-gray-600 mt-1">Tap any court to select it, or tap again to remove it. All selected courts share the same date and time.</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-brand-pink/20">
                    <p aria-live="polite" className="text-sm font-bold text-brand-navy">{selectedCourts.length} of {courts.length} courts selected</p>
                    {courts.length > 0 && (
                      <button type="button" onClick={() => {
                        setSelectedIds(selectedCourts.length === courts.length ? [] : courts.map((c) => c.id))
                        setHour(null)
                      }} className="text-xs font-bold text-brand-pink-dark border border-brand-pink/40 bg-white hover:bg-brand-pink-light px-3 py-2 rounded-lg">
                        {selectedCourts.length === courts.length ? 'Clear selection' : 'Select all courts'}
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {courts.map((c) => {
                    const selected = selectedIds.includes(c.id)
                    return (
                      <button type="button" key={c.id} aria-pressed={selected} aria-label={`${c.name}, ${selected ? 'selected; tap to remove' : 'tap to select'}`} onClick={() => toggleCourt(c.id)}
                        className={`text-left rounded-2xl border-2 overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-pink/40 ${selected ? 'border-brand-pink ring-2 ring-brand-pink shadow-md' : 'border-gray-200 hover:border-brand-pink/60'}`}>
                        <div className={`relative h-20 bg-gradient-to-r ${GRAD[c.id] || 'from-gray-400 to-gray-600'} flex items-center justify-center px-10`}>
                          <span className="text-white font-black text-3xl">{c.name}</span>
                          <span aria-hidden="true" className={`absolute top-3 right-3 w-7 h-7 rounded-md border-2 flex items-center justify-center shadow-sm ${selected ? 'bg-white border-white text-brand-pink' : 'bg-black/10 border-white text-white'}`}>
                            {selected && <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg>}
                          </span>
                        </div>
                        <div className={`p-4 ${selected ? 'bg-brand-pink-light/30' : 'bg-white'}`}>
                          <div className="flex flex-wrap justify-between items-start gap-2">
                            <div>
                              <p className="font-bold text-brand-navy">{c.name}</p>
                              <p className="text-gray-500 text-xs">{c.type}</p>
                            </div>
                            <p className="text-brand-pink font-black text-lg">₱{RATE_BEFORE_6PM}–{RATE_FROM_6PM}<span className="text-xs text-gray-400 font-normal">/hr</span></p>
                          </div>
                          <div className={`mt-3 rounded-lg py-2 px-3 flex items-center justify-center gap-2 text-sm font-bold ${selected ? 'bg-brand-pink-dark text-white' : 'border border-gray-200 bg-white text-brand-navy'}`}>
                            {selected ? (
                              <><svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg> Selected</>
                            ) : (
                              <><svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg> Select court</>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
                {selectedCourts.length > 1 && !multiCourtEnabled && (
                  <div role="status" className="mt-4 p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-sm">
                    <p>{multiCourtChecking ? 'Checking multi-court checkout availability…' : 'Multi-court checkout is temporarily unavailable. Please retry the connection before paying.'}</p>
                    {!multiCourtChecking && <button type="button" className="font-bold underline mt-2" onClick={checkMultiCourtService}>Retry connection</button>}
                  </div>
                )}
              </div>

              {/* Step 2 */}
              <div className="card p-6">
                <div className="flex items-center gap-3 mb-6">
                  <div className="w-8 h-8 rounded-full bg-brand-pink text-white flex items-center justify-center font-bold text-sm">2</div>
                  <h2 className="font-bold text-brand-navy text-xl">Pick Date & Time</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mb-6">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Date</label>
                    <DatePicker selected={date} onChange={(d) => { setDate(d); setHour(null) }}
                      minDate={new Date()} dateFormat="MMMM d, yyyy"
                      excludeDateIntervals={closedPeriods.filter((p) => !p.courtId && (!p.startTime || !p.endTime)).map((p) => {
                        const [sy, sm, sd] = p.startDate.split('-').map(Number)
                        const [ey, em, ed] = p.endDate.split('-').map(Number)
                        return { start: new Date(sy, sm - 1, sd), end: new Date(ey, em - 1, ed) }
                      })} />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Duration</label>
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(48px,1fr))] gap-2">
                      {DURATIONS.map((d) => (
                        <button key={d} onClick={() => { setDuration(d); setHour(null) }}
                          className={`flex-1 py-3 rounded-xl border-2 text-sm font-semibold transition-all ${duration === d ? 'border-brand-pink bg-brand-pink text-white' : 'border-gray-200 text-gray-600 hover:border-brand-pink'}`}>
                          {d}hr{d > 1 ? 's' : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mb-6 overflow-x-auto">
                  <label className="block text-sm font-semibold text-gray-700 mb-3">
                    Court Availability — {format(date, 'MMM d, yyyy')}
                  </label>
                  {partialClosures.length > 0 && (
                    <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
                      {partialClosures.map((p) => {
                        const courtLabel = p.courtId ? (courts.find((c) => c.id === p.courtId)?.name || p.courtId) : 'All courts'
                        const timeRange = p.startTime && p.endTime ? `${timeLabel(parseInt(p.startTime))} – ${timeLabel(parseInt(p.endTime))}` : 'All day'
                        return `${courtLabel} — ${timeRange}${p.reason ? ` (${p.reason})` : ''}`
                      }).join(' · ')} closed on this date.
                    </p>
                  )}
                  <table className="w-full text-sm border-separate border-spacing-0 rounded-xl overflow-hidden border border-gray-200">
                    <thead>
                      <tr>
                        <th className="bg-brand-navy text-white text-xs font-bold py-2 px-3 text-left">Time</th>
                        {courts.map((c) => (
                          <th key={c.id} className="bg-brand-navy text-white text-xs font-bold py-2 px-3 text-center">{c.name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i).map((h) => (
                        <tr key={h} className="border-t border-gray-100">
                          <td className="bg-brand-navy/90 text-white text-xs font-semibold py-2 px-3 whitespace-nowrap">{timeLabel(h)} – {timeLabel(h + 1)}</td>
                          {courts.map((c) => {
                            const hourClosed = !bookingsOpen || !!getHourClosedReason(selectedDateStr, h, c.id)
                            if (hourClosed) {
                              return (
                                <td key={c.id} className="text-center text-xs font-semibold py-2 px-3 bg-gray-100 text-gray-400">
                                  Closed
                                </td>
                              )
                            }
                            const slots = allCourtsSlots[c.id]
                             const unavailable = !Array.isArray(slots)
                             const booked = !unavailable && slots.includes(h)
                            return (
                              <td key={c.id} className={`text-center text-xs font-semibold py-2 px-3 ${unavailable ? 'bg-gray-100 text-gray-400' : booked ? 'bg-red-50 text-red-500' : 'bg-green-50 text-green-600'}`}>
                                {unavailable ? (loadingSlots ? 'Loading' : 'Unavailable') : booked ? 'Booked' : 'Available'}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {selectedCourts.length ? (
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">
                      {selectedCourts.length > 1 ? 'Available for All Selected Courts' : 'Available Time Slots'}
                      {loadingSlots && <span className="text-brand-pink ml-2 text-xs animate-pulse">Loading...</span>}
                    </label>
                    <p className="text-xs text-gray-400 mb-3">₱{RATE_BEFORE_6PM}/hr until 6:00 PM · ₱{RATE_FROM_6PM}/hr from 6:00 PM onwards</p>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                      {Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i).map((h) => {
                        const avail = isAvail(h) && !effectivelyClosed
                        const sel = hour === h
                        return (
                          <button key={h} disabled={!avail} onClick={() => setHour(h)}
                            className={`time-slot ${!avail ? 'booked' : ''} ${sel ? 'selected' : ''}`}>
                            {timeLabel(h)}
                          </button>
                        )
                      })}
                    </div>
                    <div className="flex gap-4 mt-3">
                      <span className="flex items-center gap-1.5 text-xs text-gray-500"><span className="w-3 h-3 rounded bg-brand-pink inline-block" /> Selected</span>
                      <span className="flex items-center gap-1.5 text-xs text-gray-500"><span className="w-3 h-3 rounded bg-gray-200 inline-block" /> Booked</span>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-400">
                    <p className="text-4xl mb-2">🏓</p>
                    <p className="text-sm">Select courts above to see common available time slots</p>
                  </div>
                )}
              </div>

              {/* Step 3 */}
              <div className="card p-6">
                <div className="flex items-center gap-3 mb-6">
                  <div className="w-8 h-8 rounded-full bg-brand-pink text-white flex items-center justify-center font-bold text-sm">3</div>
                  <h2 className="font-bold text-brand-navy text-xl">Your Details</h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Full Name *</label>
                    <input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                      placeholder="Juan dela Cruz" className="input-field" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Phone Number *</label>
                    <input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                      placeholder="09XXXXXXXXX" className="input-field" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Email (optional)</label>
                    <input value={form.customerEmail} onChange={(e) => setForm({ ...form, customerEmail: e.target.value })}
                      placeholder="juan@email.com" className="input-field" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Notes (optional)</label>
                    <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      rows={3} className="input-field resize-none" placeholder="Any special requests..." />
                  </div>
                </div>

                <label className="flex items-start gap-3 mt-6 p-4 bg-gray-50 rounded-xl cursor-pointer">
                  <input type="checkbox" checked={agreedToPolicy}
                    onChange={(e) => setAgreedToPolicy(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-brand-pink shrink-0" />
                  <span className="text-sm text-gray-600">
                    I have read and agree to the{' '}
                    <Link to="/policy" target="_blank" className="text-brand-pink font-semibold hover:underline">
                      Court Booking Policy
                    </Link>, including the non-cancellable, non-refundable, and weather-related terms.
                  </span>
                </label>
              </div>
            </div>

            {/* Summary */}
            <div className="lg:col-span-1">
              <div className="card p-6 sticky top-24">
                <h3 className="font-bold text-brand-navy text-lg mb-5 pb-4 border-b border-gray-100">Summary</h3>
                <div className="space-y-4 text-sm">
                  {[
                    ['Courts', selectedCourts.map((c) => c.name).join(', ') || '—'],
                    ['Type', selectedCourts[0]?.type || '—'],
                    ['Date', format(date, 'MMM d, yyyy')],
                    ['Time', hour !== null ? `${timeLabel(hour)} – ${timeLabel(hour + duration)}` : '—'],
                    ['Duration', `${duration} hour${duration > 1 ? 's' : ''}`],
                    ['Rate per court', rateLabel],
                    ...(selectedCourts.length > 1 ? [['Courts selected', String(selectedCourts.length)]] : []),
                  ].map(([l, v]) => (
                    <div key={l} className="flex justify-between gap-2">
                      <span className="text-gray-500">{l}</span>
                      <span className="font-semibold text-brand-navy text-right">{v}</span>
                    </div>
                  ))}
                  <div className="pt-4 border-t border-gray-100 flex justify-between items-center">
                    <span className="font-bold text-brand-navy">Total</span>
                    <span className="text-2xl font-black text-brand-pink">{hour !== null ? `₱${total.toLocaleString()}` : '—'}</span>
                  </div>
                </div>

                <button onClick={handleProceed}
                  disabled={effectivelyClosed || !selectedCourts.length || (selectedCourts.length > 1 && !multiCourtEnabled) || hour === null || !isAvail(hour) || !form.customerName || !form.customerPhone || !agreedToPolicy}
                  className="w-full mt-6 bg-brand-pink hover:bg-brand-pink-dark disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-bold py-4 rounded-2xl transition-colors text-lg">
                  {effectivelyClosed ? 'Bookings Closed' : 'Proceed to Payment →'}
                </button>

                <p className="text-center text-gray-400 text-xs mt-4">🔒 Secure — no payment collected now</p>

                <div className="mt-5 pt-4 border-t border-gray-100 text-center">
                  <p className="text-xs text-gray-500">Need help?</p>
                  <a href="tel:09703778990" className="text-brand-pink font-bold text-sm">📞 09703778990</a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Footer />
    </>
  )
}
