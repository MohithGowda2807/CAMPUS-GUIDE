import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PUBLIC_EVENT_MODE } from './config/eventMode';
import { AuthProvider } from './context/AuthContext';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ServerSettingsModal } from './components/ServerSettingsModal';
import { BuildingIndoorPage } from './pages/BuildingIndoorPage';
import { CampusGuidePage } from './pages/CampusGuidePage';
import { CampusMapPage } from './pages/CampusMapPage';
import { DirectoryPage } from './pages/DirectoryPage';
import { FacilitiesPage } from './pages/FacilitiesPage';
import { HomePage } from './pages/HomePage';
import { StaffLoginPage } from './pages/StaffLoginPage';
import { StaffPortalPage } from './pages/StaffPortalPage';

export default function App() {
  const [serverModalOpen, setServerModalOpen] = useState(false);

  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/map" element={<CampusMapPage />} />
          <Route path="/guide" element={<CampusGuidePage />} />
          <Route path="/facilities" element={<FacilitiesPage />} />
          {!PUBLIC_EVENT_MODE ? (
            <>
              <Route path="/buildings" element={<BuildingIndoorPage />} />
              <Route path="/buildings/:buildingId" element={<BuildingIndoorPage />} />
              <Route path="/directory" element={<DirectoryPage />} />
              <Route path="/login" element={<StaffLoginPage />} />
              <Route path="/portal" element={<StaffPortalPage />} />
            </>
          ) : (
            <>
              <Route path="/buildings" element={<Navigate to="/map" replace />} />
              <Route path="/buildings/:buildingId" element={<Navigate to="/map" replace />} />
              <Route path="/directory" element={<Navigate to="/map" replace />} />
              <Route path="/login" element={<Navigate to="/map" replace />} />
              <Route path="/portal" element={<Navigate to="/map" replace />} />
            </>
          )}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>

        {/* Global Native Mobile Bottom Navigation Bar */}
        <MobileBottomNav onOpenSettings={() => setServerModalOpen(true)} />

        {/* Server & Offline Backend Configuration Dialog */}
        <ServerSettingsModal
          isOpen={serverModalOpen}
          onClose={() => setServerModalOpen(false)}
        />
      </BrowserRouter>
    </AuthProvider>
  );
}
