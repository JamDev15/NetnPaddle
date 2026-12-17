import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { format } from 'date-fns'
import toast from 'react-hot-toast'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import { api, UPLOADS_BASE } from '../utils/api'

function fmtTime(t) {
  if (!t) return '—'
  const h = parseInt(t) % 24
  const ap = h < 12 ? 'AM' : 'PM'
  const d = h === 0 ? 12 : h > 12 ? h - 12 : h
  return `${d}:00 ${ap}`
}

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif', 'bmp', 'tiff']
const MAX_FILE_MB = 10

function validateRef(ref) {
  const clean = ref.replace(/\s/g, '')
  if (!clean) return 'Reference number is required'
  if (!/^\d+$/.test(clean)) return 'Reference number must contain numbers only'
  if (clean.length < 10) return 'Reference number must be at least 10 digits'
  return null
}

export default function Payment() {
  const navigate = useNavigate()
  const [booking, setBooking] = useState(null)
  const [gcashRef, setGcashRef] = useState('')
  const [refError, setRefError] = useState('')
  const [screenshot, setScreenshot] = useState(null)
  const [preview, setPreview] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [submissionError, setSubmissionError] = useState('')
  const [multiCheck, setMultiCheck] = useState({ ready: false, error: '', alreadySubmitted: false })
  const isMulti = (booking?.courtIds?.length || 0) > 1

  const isImageFile = (file) => {
    if (file.type.startsWith('image/')) return true
    const ext = file.name.split('.').pop().toLowerCase()
    return IMAGE_EXTENSIONS.includes(ext)
  }

  const handleFileChange = (e) => {
    const file = e.target.files[0]
    if (!file) return
    if (!isImageFile(file)) {
      toast.error('Please upload an image file (JPG, PNG, WEBP, HEIC)')
      return
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      toast.error(`File too large. Maximum size is ${MAX_FILE_MB}MB`)
      return
    }
    setScreenshot(file)
    setPreview(URL.createObjectURL(file))
  }

  const handleDrop = (e) => {
    e.preventDefault()
    const file = e.dataTransfer.files[0]
    if (!file) return
    if (!isImageFile(file)) {
      toast.error('Please upload an image file (JPG, PNG, WEBP, HEIC)')
      return
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      toast.error(`File too large. Maximum size is ${MAX_FILE_MB}MB`)
      return
    }
    setScreenshot(file)
    setPreview(URL.createObjectURL(file))
  }

  useEffect(() => {
    document.title = "Payment — Net N' Paddle"
    const data = sessionStorage.getItem('pendingBooking')
    if (!data) { navigate('/booking'); return }
    setBooking(JSON.parse(data))
  }, [navigate])

  useEffect(() => {
    if (!isMulti || !booking) return
    let active = true
    api.post('/bookings/multi-court/check', booking).then((result) => {
      if (!active) return
      if (result.totalAmount !== booking.totalAmount) {
        setMultiCheck({ ready: false, error: 'The booking price changed. Please select courts again.', alreadySubmitted: false })
      } else {
        setMultiCheck({ ready: true, error: '', alreadySubmitted: result.alreadySubmitted === true })
      }
    }).catch((err) => {
      if (active) setMultiCheck({ ready: false, error: err.message || 'Unable to verify court availability.', alreadySubmitted: false })
    })
    return () => { active = false }
  }, [booking, isMulti])

  const handleSubmit = async () => {
    if (isMulti && !multiCheck.ready) return toast.error('Please verify all courts before payment')
    const refErr = validateRef(gcashRef)
    if (refErr) { setRefError(refErr); return toast.error(refErr) }
    if (!screenshot) return toast.error('Please upload your payment screenshot')
    if (!confirmed) return toast.error('Please confirm you have paid the correct amount')
    setSubmissionError('')
    setLoading(true)
    try {
      const payload = { ...booking, paymentMethod: 'instapay', gcashReference: gcashRef }
      const formData = new FormData()
      formData.append('file', screenshot)
      let created
      if (isMulti) {
        // One transaction reserves all courts and attaches one payment screenshot.
        formData.append('payload', JSON.stringify(payload))
        const res = await fetch(`${UPLOADS_BASE}/api/bookings/multi-court`, { method: 'POST', body: formData })
        const result = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Unable to submit the multi-court booking. Contact us with your payment reference before paying again.')
        created = result
      } else {
        created = await api.post('/bookings/', payload)
        await fetch(`${UPLOADS_BASE}/api/bookings/${created.id}/screenshot`, { method: 'POST', body: formData })
      }

      sessionStorage.removeItem('pendingBooking')
      sessionStorage.setItem('confirmedBooking', JSON.stringify(created))
      navigate('/booking-success')
    } catch (err) {
      if (isMulti) setSubmissionError(err.message || 'Unable to submit booking.')
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (!booking) return null

  if (isMulti && !multiCheck.ready) return (
    <>
      <Navbar />
      <div className="min-h-screen bg-gray-50 pt-32 px-4">
        <div className="card max-w-lg mx-auto p-6 text-center">
          <h1 className="font-bold text-brand-navy text-xl mb-3">Checking All Selected Courts</h1>
          <p className="text-gray-600 mb-5">{multiCheck.error || 'Please wait while we verify availability and the combined price.'}</p>
          {multiCheck.error && <button className="btn-primary" onClick={() => navigate('/booking')}>Return to Booking</button>}
        </div>
      </div>
      <Footer />
    </>
  )

  const dateFmt = booking.date ? format(new Date(booking.date + 'T00:00:00'), 'MMMM d, yyyy') : '—'
  const endHour = booking.timeStart ? parseInt(booking.timeStart) + booking.duration : 0
  const timeEnd = fmtTime(`${String(endHour).padStart(2, '0')}:00`)

  return (
    <>
      <Navbar />
      <div className="min-h-screen bg-gray-50 pt-20">
        {/* Header */}
        <div className="hero-gradient py-12 text-center">
          <h1 className="text-3xl md:text-4xl font-black text-white">Complete Payment</h1>
          <p className="text-white/70 mt-2">Scan the QR code below to pay via InstaPay</p>
        </div>

        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">

            {/* Payment Section */}
            <div className="lg:col-span-3">
              <div className="card p-6">

                {/* GoTyme Header */}
                <div className="flex items-center gap-3 mb-6 pb-5 border-b border-gray-100">
                  <div className="w-12 h-12 rounded-2xl bg-cyan-500 flex items-center justify-center text-white font-black text-lg shadow">
                    GT
                  </div>
                  <div>
                    <h2 className="font-bold text-brand-navy text-xl">GoTyme Bank</h2>
                    <p className="text-gray-500 text-sm">Pay via InstaPay — works with any bank app</p>
                  </div>
                </div>

                {multiCheck.alreadySubmitted ? (
                  <p className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800 mb-6">
                    This checkout was already submitted. Do not pay again. Enter the same payment reference and screenshot to retrieve your confirmation.
                  </p>
                ) : (<>
                {/* Amount highlight */}
                <div className="bg-brand-pink/5 border-2 border-brand-pink/20 rounded-2xl p-4 mb-6 text-center">
                  <p className="text-gray-500 text-sm mb-1">Amount to Pay</p>
                  <p className="text-4xl font-black text-brand-pink">₱{booking.totalAmount?.toLocaleString()}</p>
                </div>

                {/* Steps */}
                <ol className="space-y-2 mb-6">
                  {[
                    'Open your banking app (GCash, Maya, BDO, BPI, etc.)',
                    'Tap Send Money → Scan QR',
                    `Scan the QR code below and enter ₱${booking.totalAmount?.toLocaleString()}`,
                    'Complete the transfer',
                    'Copy your Reference Number and enter it below',
                  ].map((step, i) => (
                    <li key={i} className="flex items-start gap-3 text-sm text-gray-700">
                      <span className="w-6 h-6 rounded-full bg-brand-navy text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      {step}
                    </li>
                  ))}
                </ol>

                {/* QR Code */}
                <div className="bg-white rounded-3xl border-2 border-cyan-200 p-5 flex flex-col items-center mb-6 shadow-sm">
                  <img
                    src="/payment-qr.jpg"
                    alt="GoTyme Bank InstaPay QR Code"
                    className="w-64 h-64 object-contain rounded-2xl"
                  />
                  <div className="mt-4 text-center">
                    <p className="font-black text-brand-navy text-base tracking-wide">FELBEN CARLO RIMANDO</p>
                    <p className="text-gray-500 text-sm mt-0.5">GoTyme Bank · ••••••• 9528</p>
                    <div className="flex items-center justify-center gap-1 mt-2">
                      <span className="text-blue-600 font-bold text-sm">insta</span>
                      <span className="text-red-500 font-bold text-sm">Pay</span>
                    </div>
                    <p className="text-gray-400 text-xs mt-1">Transfer fees may apply</p>
                  </div>
                </div>

                </>)}

                {/* Reference Number */}
                <div className="mb-5">
                  <label className="block text-sm font-bold text-brand-navy mb-2">
                    InstaPay Reference Number <span className="text-brand-pink">*</span>
                  </label>
                  <input
                    value={gcashRef}
                    onChange={(e) => { setGcashRef(e.target.value); setRefError('') }}
                    onBlur={() => { const err = validateRef(gcashRef); setRefError(err || '') }}
                    placeholder="e.g. 123456789012 (numbers only)"
                    className={`input-field ${refError ? 'border-red-400 bg-red-50' : ''}`}
                  />
                  {refError && <p className="text-red-500 text-xs mt-1">{refError}</p>}
                  <p className="text-gray-400 text-xs mt-1">Found in your bank app after the transfer is complete</p>
                </div>

                {/* Screenshot Upload */}
                <div className="mb-6">
                  <label className="block text-sm font-bold text-brand-navy mb-2">
                    Upload Payment Screenshot <span className="text-brand-pink">*</span>
                  </label>

                  {!preview ? (
                    <label
                      onDrop={handleDrop}
                      onDragOver={(e) => e.preventDefault()}
                      className="flex flex-col items-center justify-center w-full h-40 border-2 border-dashed border-brand-pink/40 rounded-2xl bg-brand-pink/5 hover:bg-brand-pink/10 cursor-pointer transition-colors"
                    >
                      <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
                      <div className="text-center px-4">
                        <div className="text-4xl mb-2">📸</div>
                        <p className="text-sm font-semibold text-brand-navy">Tap to upload screenshot</p>
                        <p className="text-xs text-gray-400 mt-1">or drag and drop here</p>
                        <p className="text-xs text-gray-400">JPG, PNG, HEIC accepted</p>
                      </div>
                    </label>
                  ) : (
                    <div className="relative rounded-2xl overflow-hidden border-2 border-brand-lime">
                      <img src={preview} alt="Payment screenshot" className="w-full max-h-64 object-contain bg-gray-50" />
                      <button
                        type="button"
                        onClick={() => { setScreenshot(null); setPreview(null) }}
                        className="absolute top-2 right-2 w-8 h-8 bg-red-500 text-white rounded-full flex items-center justify-center text-lg font-bold hover:bg-red-600 transition-colors shadow"
                      >
                        ×
                      </button>
                      <div className="bg-brand-lime/20 py-2 px-4 flex items-center gap-2">
                        <svg className="w-4 h-4 text-brand-lime-dark" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                        <span className="text-xs font-semibold text-brand-lime-dark">Screenshot ready to upload</span>
                      </div>
                    </div>
                  )}
                  <p className="text-xs text-gray-400 mt-2">
                    Take a screenshot of your payment confirmation and upload it here
                  </p>
                </div>

                {/* Confirmation checkbox */}
                <label className={`flex items-start gap-3 mb-5 p-4 rounded-2xl border-2 cursor-pointer transition-colors ${confirmed ? 'border-brand-lime bg-brand-lime/5' : 'border-gray-200 hover:border-brand-lime/50'}`}>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    className="mt-0.5 w-5 h-5 accent-brand-pink shrink-0"
                  />
                  <span className="text-sm text-gray-700">
                    I confirm I have transferred <span className="font-black text-brand-pink">₱{booking.totalAmount?.toLocaleString()}</span> to <span className="font-bold text-brand-navy">FELBEN CARLO RIMANDO</span> via GoTyme Bank InstaPay and my screenshot shows the correct amount.
                  </span>
                </label>

                {submissionError && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 mb-4">{submissionError} If you already transferred payment, do not pay again. Call 09703778990 with your payment reference for assistance.</p>}

                {/* Confirm Button */}
                <button
                  onClick={handleSubmit}
                  disabled={loading || !screenshot || !confirmed || !gcashRef}
                  className="w-full bg-brand-pink hover:bg-brand-pink-dark disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-bold py-4 rounded-2xl transition-colors text-lg shadow-lg"
                >
                  {loading ? 'Uploading & Confirming...' : 'Confirm Booking & Submit Payment'}
                </button>

                <div className="flex items-center justify-center gap-2 mt-4 text-gray-400 text-xs">
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                  Your booking is secured once confirmed
                </div>
              </div>
            </div>

            {/* Summary Sidebar */}
            <div className="lg:col-span-2">
              <div className="card p-6 sticky top-24">
                <h3 className="font-bold text-brand-navy text-lg mb-5 pb-4 border-b border-gray-100">
                  Booking Summary
                </h3>
                <div className="space-y-3 text-sm">
                  {[
                    ['Courts', booking.courtName],
                    ...(isMulti ? [['Courts selected', String(booking.courtIds.length)]] : []),
                    ['Date', dateFmt],
                    ['Time', `${fmtTime(booking.timeStart)} – ${timeEnd}`],
                    ['Duration', `${booking.duration} hour${booking.duration > 1 ? 's' : ''}`],
                    ['Rate per court', booking.rateLabel || `₱${booking.pricePerHour}/hr`],
                    ['Player', booking.customerName],
                    ['Phone', booking.customerPhone],
                  ].map(([l, v]) => (
                    <div key={l} className="flex justify-between gap-2">
                      <span className="text-gray-500 shrink-0">{l}</span>
                      <span className="font-semibold text-brand-navy text-right">{v}</span>
                    </div>
                  ))}
                  <div className="pt-4 border-t border-gray-100 flex justify-between items-center">
                    <span className="font-bold text-brand-navy">Total</span>
                    <span className="text-2xl font-black text-brand-pink">
                      ₱{booking.totalAmount?.toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* GoTyme info in sidebar */}
                <div className="mt-6 bg-cyan-50 rounded-2xl p-4 text-center border border-cyan-200">
                  <p className="text-xs text-gray-500 mb-1">Send payment to</p>
                  <p className="font-black text-brand-navy text-sm">FELBEN CARLO RIMANDO</p>
                  <p className="text-xs text-gray-500">GoTyme Bank</p>
                </div>

                <div className="mt-4 text-center">
                  <p className="text-xs text-gray-400">Need help?</p>
                  <a href="tel:09703778990" className="text-brand-pink font-bold text-sm">
                    📞 09703778990
                  </a>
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
