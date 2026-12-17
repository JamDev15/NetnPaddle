import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import Home from './pages/Home'
import Booking from './pages/Booking'
import Payment from './pages/Payment'
import BookingSuccess from './pages/BookingSuccess'
import Policy from './pages/Policy'
import AdminLogin from './pages/admin/Login'
import AdminDashboard from './pages/admin/Dashboard'
import { getAdminToken } from './utils/api'

function ProtectedAdmin({ children }) {
  const token = getAdminToken()
  return token ? children : <Navigate to="/admin/login" replace />
}

function HomeOrAdmin() {
  const { hash } = useLocation()
  const installed = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches
  return installed && !hash && getAdminToken()
    ? <Navigate to="/admin" replace />
    : <Home />
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomeOrAdmin />} />
        <Route path="/booking" element={<Booking />} />
        <Route path="/payment" element={<Payment />} />
        <Route path="/booking-success" element={<BookingSuccess />} />
        <Route path="/policy" element={<Policy />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin" element={<ProtectedAdmin><AdminDashboard /></ProtectedAdmin>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
