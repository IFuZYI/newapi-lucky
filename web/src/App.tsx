import { Themes, Inventory } from './pages/Management';
import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireAdmin, RequireAuth } from './components/Guards';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { LotteryDetailPage } from './pages/LotteryDetailPage';
import { MePage } from './pages/MePage';
import { AdminHomePage } from './pages/AdminHomePage';
import { AdminLotteriesPage } from './pages/AdminLotteriesPage';
import { AdminNewLotteryPage } from './pages/AdminNewLotteryPage';
import { AdminLotteryPage } from './pages/AdminLotteryPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { AdminAuditPage } from './pages/AdminAuditPage';
import { NotFoundPage } from './pages/NotFoundPage';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route
          path="admin/themes"
          element={
            <RequireAdmin>
              <Themes />
            </RequireAdmin>
          }
        />
        <Route
          path="admin/inventory"
          element={
            <RequireAdmin>
              <Inventory />
            </RequireAdmin>
          }
        />
        <Route index element={<HomePage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="lotteries/:id" element={<LotteryDetailPage />} />
        <Route
          path="me"
          element={
            <RequireAuth>
              <MePage />
            </RequireAuth>
          }
        />
        <Route
          path="admin"
          element={
            <RequireAdmin>
              <AdminHomePage />
            </RequireAdmin>
          }
        />
        <Route
          path="admin/lotteries/new"
          element={
            <RequireAdmin>
              <AdminNewLotteryPage />
            </RequireAdmin>
          }
        />
        <Route
          path="admin/lotteries"
          element={
            <RequireAdmin>
              <AdminLotteriesPage />
            </RequireAdmin>
          }
        />
        <Route
          path="admin/lotteries/:id"
          element={
            <RequireAdmin>
              <AdminLotteryPage />
            </RequireAdmin>
          }
        />
        <Route
          path="admin/users"
          element={
            <RequireAdmin>
              <AdminUsersPage />
            </RequireAdmin>
          }
        />
        <Route
          path="admin/audit"
          element={
            <RequireAdmin>
              <AdminAuditPage />
            </RequireAdmin>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
