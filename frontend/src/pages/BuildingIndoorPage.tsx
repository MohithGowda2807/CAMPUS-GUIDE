import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  Accessibility,
  Building2,
  ChevronRight,
  Layers,
  MapPin,
  Users,
} from 'lucide-react';
import { Footer } from '../components/Footer';
import { Header } from '../components/Header';
import { IndoorFloorPlanViewer } from '../components/IndoorFloorPlanViewer';
import { RvceAccessGate } from '../components/RvceAccessGate';
import { AvailabilityBadge, VerificationBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { campusApi } from '../services/api';
import type {
  Building,
  BuildingDetailResponse,
  FacultyMember,
  FloorPlanResponse,
  RoomItem,
} from '../types/campus';

export function BuildingIndoorPage() {
  const { hasRvceInternalAccess, loading: authLoading } = useAuth();
  const { buildingId } = useParams<{ buildingId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const [buildings, setBuildings] = useState<Building[]>([]);
  const [detail, setDetail] = useState<BuildingDetailResponse | null>(null);
  const [selectedFloorId, setSelectedFloorId] = useState<number | null>(() => {
    const f = searchParams.get('floor');
    return f ? Number(f) : null;
  });
  const [floorPlanData, setFloorPlanData] = useState<FloorPlanResponse | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<RoomItem | null>(null);
  const [roomOccupants, setRoomOccupants] = useState<FacultyMember[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [tileSearch, setTileSearch] = useState<string>('');
  const [tileCategory, setTileCategory] = useState<string>('ALL');

  // Directory mode when no buildingId is selected
  useEffect(() => {
    if (buildingId) return;
    setLoading(true);
    campusApi
      .getBuildings()
      .then((rows) => {
        setBuildings(rows);
        setError(null);
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [buildingId]);

  // Specific building mode
  useEffect(() => {
    if (!buildingId) return;
    setLoading(true);
    campusApi
      .getBuildingDetail(Number(buildingId))
      .then((res) => {
        setDetail(res);
        setError(null);
        const paramFloor = searchParams.get('floor');
        if (paramFloor && res.floors.some((f) => f.floor_id === Number(paramFloor))) {
          setSelectedFloorId(Number(paramFloor));
        } else if (res.floors.length > 0) {
          setSelectedFloorId(res.floors[0].floor_id);
        } else {
          setSelectedFloorId(null);
        }
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildingId]);

  // Load selected floor's plan + rooms
  useEffect(() => {
    if (!selectedFloorId) {
      setFloorPlanData(null);
      return;
    }
    campusApi
      .getFloorPlan(selectedFloorId)
      .then((fp) => {
        setFloorPlanData(fp);
        const paramRoom = searchParams.get('room');
        if (paramRoom) {
          const match = fp.rooms.find((r) => r.room_id === Number(paramRoom)) || null;
          setSelectedRoom(match);
        } else {
          setSelectedRoom(null);
        }
      })
      .catch(() => setFloorPlanData(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFloorId]);

  // Load assigned faculty when a room is selected
  useEffect(() => {
    if (!selectedRoom) {
      setRoomOccupants([]);
      return;
    }
    campusApi
      .getRoomDetail(selectedRoom.room_id)
      .then((res) => setRoomOccupants(res.occupants))
      .catch(() => setRoomOccupants([]));
  }, [selectedRoom]);

  const handleFloorChange = (floorId: number) => {
    setSelectedFloorId(floorId);
    setSelectedRoom(null);
    setSearchParams({ floor: String(floorId) }, { replace: true });
  };

  const handleRoomSelect = (room: RoomItem) => {
    setSelectedRoom(room);
    if (selectedFloorId) {
      setSearchParams(
        { floor: String(selectedFloorId), room: String(room.room_id) },
        { replace: true }
      );
    }
  };

  if (!authLoading && !hasRvceInternalAccess) {
    return (
      <RvceAccessGate
        featureTitle="Indoor Building Layouts & Floor Maps"
        featureDescription="Sign in with your official @rvce.edu.in Google account to view inside campus buildings, department floor plans, classrooms, laboratories, and seminar halls."
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA]">
      <Header />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Institutional Breadcrumb: Campus -> Building -> Floor -> Room */}
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-[#64748B]"
        >
          <Link to="/map" className="hover:text-[#27447E]">
            Campus
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <Link to="/buildings" className="hover:text-[#27447E]">
            Buildings
          </Link>
          {detail && (
            <>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-[#202938] font-semibold">
                {detail.building.building_name}
              </span>
            </>
          )}
          {floorPlanData && (
            <>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-[#27447E] font-semibold">
                {floorPlanData.floor.floor_name}
              </span>
            </>
          )}
          {selectedRoom && (
            <>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="px-2 py-0.5 rounded bg-[#EDF2FA] text-[#27447E] font-semibold">
                {selectedRoom.room_number}
              </span>
            </>
          )}
        </nav>

        {error && (
          <div className="bg-amber-50 border border-amber-200 rounded-md p-4 text-sm text-amber-900">
            {error}
          </div>
        )}

        {!buildingId ? (
          /* Building Tile Grid Overview (Box-Tile Fashion -> Click Tile for Dept Indoor Floors) */
          <div className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-[#202938]">
                  Indoor Navigation — Campus Building Tiles
                </h1>
                <p className="text-sm text-[#64748B] mt-1">
                  Click any building box tile below to open each indoor floor, laboratory, and faculty cabin of that department.
                </p>
              </div>
              <input
                type="search"
                value={tileSearch}
                onChange={(e) => setTileSearch(e.target.value)}
                placeholder="Search building tile (EEE, CSE, ECE, Admin...)"
                className="w-full md:w-80 px-3.5 py-2 text-sm bg-white border border-[#CBD5E1] rounded-lg focus:border-[#27447E] outline-none"
              />
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap gap-2">
              {[
                { key: 'ALL', label: 'All Buildings' },
                { key: 'ACADEMIC_BLOCK', label: 'Academic Departments' },
                { key: 'LABORATORY_COMPLEX', label: 'Labs & R&D Centres' },
                { key: 'ADMIN_LIB', label: 'Admin & Library' },
                { key: 'HOSTEL_AMENITY', label: 'Hostels & Auditoriums' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTileCategory(tab.key)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                    tileCategory === tab.key
                      ? 'bg-[#27447E] text-white border-[#27447E]'
                      : 'bg-white text-[#475569] border-[#E2E8F0] hover:border-[#27447E]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-8 text-sm text-[#64748B]">
                Loading campus building tiles…
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {buildings
                  .filter((b) => {
                    if (b.building_code === 'GATE-MAIN') return false;
                    if (tileCategory === 'ACADEMIC_BLOCK' && b.building_type !== 'ACADEMIC_BLOCK')
                      return false;
                    if (
                      tileCategory === 'LABORATORY_COMPLEX' &&
                      b.building_type !== 'LABORATORY_COMPLEX'
                    )
                      return false;
                    if (
                      tileCategory === 'ADMIN_LIB' &&
                      b.building_type !== 'ADMINISTRATION' &&
                      b.building_type !== 'LIBRARY'
                    )
                      return false;
                    if (
                      tileCategory === 'HOSTEL_AMENITY' &&
                      b.building_type !== 'HOSTEL' &&
                      b.building_type !== 'AUDITORIUM' &&
                      b.building_type !== 'AMENITIES'
                    )
                      return false;
                    const q = tileSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      b.building_name.toLowerCase().includes(q) ||
                      b.building_code.toLowerCase().includes(q) ||
                      b.building_type.toLowerCase().includes(q)
                    );
                  })
                  .map((b) => {
                    const isEEE = b.building_code === 'EEE';
                    return (
                      <Link
                        key={b.building_id}
                        to={`/buildings/${b.building_id}`}
                        className={`bg-white rounded-xl p-4 flex flex-col justify-between transition-all hover:shadow-md hover:-translate-y-0.5 group border ${
                          isEEE
                            ? 'border-2 border-[#27447E]'
                            : 'border-[#E2E8F0] hover:border-[#27447E]'
                        }`}
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-2.5 py-1 rounded-md bg-[#EDF2FA] text-[#27447E] text-xs font-bold">
                              {b.building_code}
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                              <Layers className="w-3 h-3" />
                              {b.total_floors}F
                            </span>
                          </div>

                          <div className="w-10 h-10 rounded-lg bg-[#F1F5F9] group-hover:bg-[#27447E] text-[#27447E] group-hover:text-white flex items-center justify-center transition-colors">
                            <Building2 className="w-5 h-5" />
                          </div>

                          <div>
                            <h2 className="text-sm sm:text-base font-bold text-[#202938] group-hover:text-[#27447E] line-clamp-2">
                              {b.building_name}
                            </h2>
                            <p className="text-[11px] font-medium text-[#64748B] uppercase tracking-wide mt-1">
                              {b.building_type.replace(/_/g, ' ')}
                            </p>
                          </div>
                        </div>

                        <div className="mt-4 pt-3 border-t border-[#F1F5F9] flex items-center justify-between text-xs font-semibold text-[#27447E]">
                          <span>
                            {isEEE
                              ? 'GF • 1F • 2F (37 Rooms)'
                              : `Open ${b.total_floors} Indoor Floor${b.total_floors === 1 ? '' : 's'}`}
                          </span>
                          <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </Link>
                    );
                  })}
              </div>
            )}
          </div>
        ) : detail ? (
          /* Single Building & Indoor Floor-Plan View */
          <div className="space-y-6">
            <div>
              <Link
                to="/buildings"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-[#CBD5E1] text-xs font-semibold text-[#27447E] hover:bg-[#EDF2FA]"
              >
                ← Back to All Building Tiles
              </Link>
            </div>
            {/* Building Header Card */}
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#27447E]" />
                  <span className="text-xs font-semibold text-[#27447E]">
                    {detail.building.building_code}
                  </span>
                  <VerificationBadge status={detail.building.verification_status} />
                </div>
                <h1 className="text-2xl font-bold text-[#202938]">
                  {detail.building.building_name}
                </h1>
                {detail.building.description && (
                  <p className="text-sm text-[#64748B] max-w-3xl">
                    {detail.building.description}
                  </p>
                )}
              </div>

              <Link
                to={`/map?building=${detail.building.building_id}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md border border-[#27447E] text-[#27447E] text-xs font-semibold hover:bg-[#EDF2FA] shrink-0 self-start md:self-center"
              >
                <MapPin className="w-4 h-4" />
                Locate on Outdoor Map
              </Link>
            </div>

            {/* Google Maps Orion-Mall Style Vertical Multi-Floor Elevator Bar */}
            {detail.floors.length > 0 ? (
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3 pb-3 border-b border-[#F1F5F9]">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-lg bg-[#27447E]/10 text-[#27447E]">
                      <Layers className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-[#1E293B] tracking-tight">
                        Select Floor Level
                      </h3>
                      <p className="text-xs text-[#64748B]">
                        Floor-by-floor interactive indoor navigation &amp; faculty cabin directory
                      </p>
                    </div>
                  </div>
                  <div className="text-xs font-medium text-[#27447E] bg-[#EDF2FA] px-3 py-1.5 rounded-full self-start sm:self-auto">
                    {detail.floors.length} Floors Mapped
                  </div>
                </div>

                {/* Vertical Elevator / Mall Stack Layout */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {[...detail.floors].reverse().map((fl) => {
                    const active = fl.floor_id === selectedFloorId;
                    const levelCode =
                      fl.floor_number === 0
                        ? 'GF'
                        : fl.floor_number === 1
                        ? '1F'
                        : fl.floor_number === 2
                        ? '2F'
                        : fl.floor_number === 3
                        ? '3F'
                        : fl.floor_number < 0
                        ? `B${Math.abs(fl.floor_number)}`
                        : `${fl.floor_number}F`;

                    return (
                      <button
                        key={fl.floor_id}
                        type="button"
                        onClick={() => handleFloorChange(fl.floor_id)}
                        className={`flex items-center justify-between p-3 rounded-xl border transition-all cursor-pointer text-left ${
                          active
                            ? 'bg-[#27447E] border-[#27447E] text-white shadow-md shadow-[#27447E]/20 scale-[1.01]'
                            : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155] hover:bg-[#F1F5F9] hover:border-[#CBD5E1]'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className={`w-10 h-10 rounded-lg flex items-center justify-center font-black text-sm tracking-wide ${
                              active
                                ? 'bg-white/20 text-white'
                                : 'bg-[#E2E8F0] text-[#1E293B]'
                            }`}
                          >
                            {levelCode}
                          </span>
                          <div>
                            <div
                              className={`text-sm font-bold leading-snug ${
                                active ? 'text-white' : 'text-[#1E293B]'
                              }`}
                            >
                              {fl.floor_name}
                            </div>
                            <div
                              className={`text-xs ${
                                active ? 'text-white/80' : 'text-[#64748B]'
                              }`}
                            >
                              {fl.room_count} Venues &amp; Cabins
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-xs px-2 py-0.5 rounded font-medium ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-[#E2E8F0]/70 text-[#475569]'
                          }`}
                        >
                          {active ? 'Viewing' : 'Switch'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-sm text-[#64748B]">
                Floor records have not yet been configured for this building.
              </div>
            )}

            {/* Indoor Floor Plan + Room Directory */}
            {floorPlanData && (
              <IndoorFloorPlanViewer
                data={floorPlanData}
                selectedRoomId={selectedRoom?.room_id ?? null}
                onSelectRoom={handleRoomSelect}
              />
            )}

            {/* Selected Room Details & Assigned Faculty */}
            {selectedRoom && (
              <div className="bg-white border border-[#27447E] rounded-lg p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded bg-[#27447E] text-white text-xs font-semibold">
                        {selectedRoom.room_number}
                      </span>
                      <span className="text-xs font-medium text-[#64748B]">
                        {selectedRoom.room_type.replace(/_/g, ' ')}
                      </span>
                      <VerificationBadge status={selectedRoom.verification_status} />
                    </div>
                    <h2 className="text-lg font-bold text-[#202938] mt-1.5">
                      {selectedRoom.room_name}
                    </h2>
                    {selectedRoom.dept_name && (
                      <p className="text-xs font-medium text-[#27447E] mt-0.5">
                        {selectedRoom.dept_name}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-4 text-xs text-[#64748B]">
                    {selectedRoom.capacity ? (
                      <span>Capacity: {selectedRoom.capacity} seats</span>
                    ) : null}
                    {selectedRoom.is_accessible && (
                      <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
                        <Accessibility className="w-4 h-4" />
                        Accessible
                      </span>
                    )}
                  </div>
                </div>

                {selectedRoom.description && (
                  <p className="text-sm text-[#64748B]">{selectedRoom.description}</p>
                )}

                {roomOccupants.length > 0 && (
                  <div className="pt-3 border-t border-[#E2E8F0] space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#64748B] flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#27447E]" />
                      Assigned Faculty / Staff in {selectedRoom.room_number}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {roomOccupants.map((occ) => (
                        <div
                          key={occ.staff_id}
                          className="p-3 rounded-md bg-[#F5F7FA] border border-[#E2E8F0] flex items-center justify-between gap-3"
                        >
                          <div>
                            <div className="text-sm font-semibold text-[#202938]">
                              {occ.display_name}
                            </div>
                            <div className="text-xs text-[#64748B]">{occ.designation}</div>
                          </div>
                          <AvailabilityBadge state={occ.effective_availability} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null}
      </main>

      <Footer />
    </div>
  );
}
