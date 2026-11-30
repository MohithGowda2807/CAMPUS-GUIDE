import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useCampusData } from '../../src/context/CampusDataContext';
import { useTheme } from '../../src/context/ThemeContext';
import { getFacilityIcon } from '../../src/components/NativeCampusMap';
import { IndoorFloorModal } from '../../src/components/IndoorFloorModal';
import { Radius } from '../../src/theme/spacing';
import type { Building, FacilityItem } from '../../src/types/campus';

const FACILITY_FILTERS = [
  { key: 'ALL', label: 'All' },
  { key: 'CAFETERIA_FOOD', label: 'Cafeterias' },
  { key: 'GATE_RECEPTION', label: 'Gate & Metro' },
  { key: 'MEDICAL_FIRST_AID', label: 'Clinic' },
  { key: 'LIBRARY', label: 'Library' },
  { key: 'BANK_ATM', label: 'Bank & ATM' },
  { key: 'PARKING', label: 'Parking' },
  { key: 'ADMIN_SERVICE', label: 'Admin' },
];

const BUILDING_TILE_FILTERS = [
  { key: 'ALL', label: 'All Buildings' },
  { key: 'ACADEMIC_BLOCK', label: 'Departments' },
  { key: 'LABORATORY_COMPLEX', label: 'Labs & R&D' },
  { key: 'ADMIN_LIB', label: 'Admin & Library' },
  { key: 'HOSTEL_AMENITY', label: 'Hostels & Halls' },
];

function getBuildingTileIcon(b: Building): keyof typeof Ionicons.glyphMap {
  if (b.building_code === 'EEE') return 'flash-outline';
  if (b.building_code === 'CSE' || b.building_code === 'ISE' || b.building_code === 'AIML')
    return 'terminal-outline';
  if (b.building_code === 'ECE' || b.building_code === 'ETE') return 'hardware-chip-outline';
  if (b.building_type === 'LIBRARY') return 'library-outline';
  if (b.building_type === 'ADMINISTRATION') return 'shield-checkmark-outline';
  if (b.building_type === 'HOSTEL') return 'bed-outline';
  if (b.building_type === 'LABORATORY_COMPLEX') return 'flask-outline';
  if (b.building_type === 'AUDITORIUM') return 'megaphone-outline';
  return 'business-outline';
}

export default function ServicesScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; cat?: string }>();
  const { facilities, buildings, selectFacility, selectBuilding } = useCampusData();
  const { isGlass, theme } = useTheme();

  const [activeTab, setActiveTab] = useState<'INDOOR_BUILDINGS' | 'AMENITIES'>('INDOOR_BUILDINGS');
  const [facCategory, setFacCategory] = useState('ALL');
  const [bldgFilter, setBldgFilter] = useState('ALL');
  const [bldgSearch, setBldgSearch] = useState('');
  const [selectedIndoorBuilding, setSelectedIndoorBuilding] = useState<Building | null>(null);

  useEffect(() => {
    if (params.tab === 'AMENITIES') {
      setActiveTab('AMENITIES');
    } else if (params.tab === 'INDOOR_BUILDINGS') {
      setActiveTab('INDOOR_BUILDINGS');
    }
    if (params.cat) {
      setFacCategory(params.cat);
    }
  }, [params.tab, params.cat]);

  const filteredBuildings = useMemo(() => {
    const q = bldgSearch.trim().toLowerCase();
    return buildings.filter((b) => {
      if (b.building_code === 'GATE-MAIN') return false;
      if (bldgFilter === 'ACADEMIC_BLOCK' && b.building_type !== 'ACADEMIC_BLOCK') return false;
      if (bldgFilter === 'LABORATORY_COMPLEX' && b.building_type !== 'LABORATORY_COMPLEX')
        return false;
      if (
        bldgFilter === 'ADMIN_LIB' &&
        b.building_type !== 'ADMINISTRATION' &&
        b.building_type !== 'LIBRARY'
      )
        return false;
      if (
        bldgFilter === 'HOSTEL_AMENITY' &&
        b.building_type !== 'HOSTEL' &&
        b.building_type !== 'AUDITORIUM' &&
        b.building_type !== 'AMENITIES'
      )
        return false;

      if (!q) return true;
      return (
        b.building_name.toLowerCase().includes(q) ||
        b.building_code.toLowerCase().includes(q) ||
        b.building_type.toLowerCase().includes(q) ||
        (b.description && b.description.toLowerCase().includes(q))
      );
    });
  }, [buildings, bldgFilter, bldgSearch]);

  const filteredFacilities = useMemo(() => {
    if (facCategory === 'ALL') return facilities;
    return facilities.filter((f) => f.category === facCategory);
  }, [facilities, facCategory]);

  const handleFacilitySelect = (f: FacilityItem) => {
    selectFacility(f);
    router.push('/(tabs)/map');
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: theme.colors.canvas }]}
      edges={['top', 'left', 'right']}
    >
      <View style={{ flex: 1 }}>
        {/* Header */}
        <View
          style={[
            styles.header,
            {
              backgroundColor: isGlass ? theme.colors.surfaceFloating : theme.colors.surface,
              borderBottomColor: theme.colors.borderSubtle,
            },
          ]}
        >
          {isGlass && <BlurView intensity={65} tint="dark" style={StyleSheet.absoluteFill} />}
          <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
            Indoor & Campus Services
          </Text>
          <Text style={[styles.subtitle, { color: theme.colors.textSecondary }]}>
            Select any building box tile to view its department floors, labs & cabins
          </Text>

          {/* Segmented Tab Switcher (Indoor Building Tiles vs Facilities) */}
          <View
            style={[
              styles.tabSwitcher,
              {
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.borderSubtle,
              },
            ]}
          >
            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeTab === 'INDOOR_BUILDINGS' && { backgroundColor: theme.colors.primary },
              ]}
              onPress={() => setActiveTab('INDOOR_BUILDINGS')}
            >
              <Ionicons
                name="grid"
                size={15}
                color={activeTab === 'INDOOR_BUILDINGS' ? '#FFFFFF' : theme.colors.textSecondary}
              />
              <Text
                style={[
                  styles.tabText,
                  {
                    color:
                      activeTab === 'INDOOR_BUILDINGS' ? '#FFFFFF' : theme.colors.textSecondary,
                  },
                ]}
              >
                Indoor Building Tiles ({buildings.length})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeTab === 'AMENITIES' && { backgroundColor: theme.colors.primary },
              ]}
              onPress={() => setActiveTab('AMENITIES')}
            >
              <Ionicons
                name="compass"
                size={15}
                color={activeTab === 'AMENITIES' ? '#FFFFFF' : theme.colors.textSecondary}
              />
              <Text
                style={[
                  styles.tabText,
                  {
                    color: activeTab === 'AMENITIES' ? '#FFFFFF' : theme.colors.textSecondary,
                  },
                ]}
              >
                Facilities ({facilities.length})
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          {activeTab === 'INDOOR_BUILDINGS' ? (
            <>
              {/* Search Bar for Building Tiles */}
              <View
                style={[
                  styles.bldgSearchBox,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.borderSubtle,
                  },
                ]}
              >
                <Ionicons name="search" size={17} color={theme.colors.primary} />
                <TextInput
                  style={[styles.bldgSearchInput, { color: theme.colors.textPrimary }]}
                  value={bldgSearch}
                  onChangeText={setBldgSearch}
                  placeholder="Filter building tiles (EEE, CSE, ECE, Admin, Library...)"
                  placeholderTextColor={theme.colors.textMuted}
                />
                {bldgSearch.length > 0 && (
                  <TouchableOpacity onPress={() => setBldgSearch('')}>
                    <Ionicons name="close-circle" size={17} color={theme.colors.textMuted} />
                  </TouchableOpacity>
                )}
              </View>

              {/* Category Chips */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.catFilterRow}
              >
                {BUILDING_TILE_FILTERS.map((cat) => {
                  const active = bldgFilter === cat.key;
                  return (
                    <TouchableOpacity
                      key={cat.key}
                      style={[
                        styles.catChip,
                        {
                          backgroundColor: active ? theme.colors.primary : theme.colors.surface,
                          borderColor: active ? theme.colors.primary : theme.colors.borderSubtle,
                        },
                      ]}
                      onPress={() => setBldgFilter(cat.key)}
                    >
                      <Text
                        style={[
                          styles.catChipText,
                          { color: active ? '#FFFFFF' : theme.colors.textSecondary },
                        ]}
                      >
                        {cat.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* 2-COLUMN BOX-TILE GRID OF ALL CAMPUS BUILDINGS */}
              <View style={styles.tilesGrid}>
                {filteredBuildings.map((b) => {
                  const isEEE = b.building_code === 'EEE';
                  return (
                    <TouchableOpacity
                      key={`tile-${b.building_id}`}
                      activeOpacity={0.85}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setSelectedIndoorBuilding(b);
                      }}
                      style={[
                        styles.buildingTile,
                        {
                          backgroundColor: theme.colors.surface,
                          borderColor: isEEE ? theme.colors.primary : theme.colors.borderSubtle,
                          borderWidth: isEEE ? 1.5 : 1,
                        },
                        theme.shadows.card,
                      ]}
                    >
                      {/* Tile Top Row: Code Badge & Floor Count Pill */}
                      <View style={styles.tileTopRow}>
                        <View
                          style={[
                            styles.tileCodeBadge,
                            { backgroundColor: theme.colors.primarySoft },
                          ]}
                        >
                          <Text style={[styles.tileCodeText, { color: theme.colors.primary }]}>
                            {b.building_code}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.tileFloorPill,
                            { backgroundColor: theme.colors.surfaceMuted },
                          ]}
                        >
                          <Ionicons name="layers" size={11} color={theme.colors.textSecondary} />
                          <Text
                            style={[styles.tileFloorText, { color: theme.colors.textSecondary }]}
                          >
                            {b.total_floors}F
                          </Text>
                        </View>
                      </View>

                      {/* Tile Icon & Title */}
                      <View style={styles.tileCenterBody}>
                        <View
                          style={[
                            styles.tileIconCircle,
                            {
                              backgroundColor: isEEE
                                ? theme.colors.primary
                                : theme.colors.surfaceMuted,
                            },
                          ]}
                        >
                          <Ionicons
                            name={getBuildingTileIcon(b)}
                            size={20}
                            color={isEEE ? '#FFFFFF' : theme.colors.primary}
                          />
                        </View>

                        <Text
                          style={[styles.tileTitle, { color: theme.colors.textPrimary }]}
                          numberOfLines={2}
                        >
                          {b.building_name}
                        </Text>
                        <Text
                          style={[styles.tileCategory, { color: theme.colors.textMuted }]}
                          numberOfLines={1}
                        >
                          {b.building_type.replace(/_/g, ' ')}
                        </Text>
                      </View>

                      {/* Tile Bottom Footer: Open Department Floors */}
                      <View
                        style={[
                          styles.tileFooter,
                          { borderTopColor: theme.colors.divider },
                        ]}
                      >
                        <Text style={[styles.tileFooterCta, { color: theme.colors.primary }]}>
                          {isEEE ? 'GF • 1F • 2F (37 Rooms)' : `View ${b.total_floors} Floors`}
                        </Text>
                        <Ionicons
                          name="arrow-forward-circle"
                          size={16}
                          color={theme.colors.primary}
                        />
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          ) : (
            <>
              {/* Prominent Emergency / 24x7 Clinic Strip */}
              <TouchableOpacity
                activeOpacity={0.86}
                onPress={() => {
                  const clinic = facilities.find((f) => f.category === 'MEDICAL_FIRST_AID');
                  if (clinic) handleFacilitySelect(clinic);
                  else router.push('/(tabs)/map');
                }}
                style={[
                  styles.clinicBanner,
                  {
                    backgroundColor: theme.colors.dangerBg,
                    borderColor: theme.colors.danger,
                  },
                ]}
              >
                <View style={[styles.clinicIconWrap, { backgroundColor: theme.colors.surface }]}>
                  <Ionicons name="medkit" size={19} color={theme.colors.danger} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.clinicTitle, { color: theme.colors.textPrimary }]}>
                    24x7 Campus Health & First Aid Clinic
                  </Text>
                  <Text style={[styles.clinicSub, { color: theme.colors.textSecondary }]}>
                    Tap for immediate campus map location & emergency walking route
                  </Text>
                </View>
                <Ionicons name="navigate-circle" size={22} color={theme.colors.danger} />
              </TouchableOpacity>

              {/* Category Chips */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.catFilterRow}
              >
                {FACILITY_FILTERS.map((cat) => {
                  const active = facCategory === cat.key;
                  return (
                    <TouchableOpacity
                      key={cat.key}
                      style={[
                        styles.catChip,
                        {
                          backgroundColor: active ? theme.colors.primary : theme.colors.surface,
                          borderColor: active ? theme.colors.primary : theme.colors.borderSubtle,
                        },
                      ]}
                      onPress={() => setFacCategory(cat.key)}
                    >
                      <Text
                        style={[
                          styles.catChipText,
                          { color: active ? '#FFFFFF' : theme.colors.textSecondary },
                        ]}
                      >
                        {cat.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <View style={styles.facilitiesList}>
                {filteredFacilities.map((fac) => (
                  <TouchableOpacity
                    key={`fac-${fac.facility_id}`}
                    style={[
                      styles.facCard,
                      {
                        backgroundColor: theme.colors.surface,
                        borderColor: theme.colors.borderSubtle,
                      },
                    ]}
                    activeOpacity={0.85}
                    onPress={() => handleFacilitySelect(fac)}
                  >
                    <View
                      style={[
                        styles.facIconBox,
                        { backgroundColor: theme.colors.primarySoft },
                      ]}
                    >
                      <Ionicons
                        name={getFacilityIcon(fac.category)}
                        size={20}
                        color={theme.colors.primary}
                      />
                    </View>

                    <View style={styles.facBody}>
                      <Text style={[styles.facName, { color: theme.colors.textPrimary }]}>
                        {fac.facility_name}
                      </Text>
                      <Text style={[styles.facCategory, { color: theme.colors.textSecondary }]}>
                        {fac.category.replace(/_/g, ' ')}
                        {fac.building_name ? ` • ${fac.building_name}` : ''}
                      </Text>
                      {fac.opening_hours && (
                        <Text style={[styles.facHours, { color: theme.colors.textMuted }]}>
                          <Ionicons name="time-outline" size={11} color={theme.colors.textMuted} />{' '}
                          {fac.opening_hours}
                        </Text>
                      )}
                    </View>

                    <View
                      style={[
                        styles.mapPinCircle,
                        { backgroundColor: theme.colors.surfaceMuted },
                      ]}
                    >
                      <Ionicons name="navigate" size={15} color={theme.colors.primary} />
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
        </ScrollView>

        {/* Department-Specific Multi-Floor Indoor Modal */}
        <IndoorFloorModal
          visible={selectedIndoorBuilding !== null}
          building={selectedIndoorBuilding}
          onClose={() => setSelectedIndoorBuilding(null)}
          onNavigateToBuilding={(b) => {
            setSelectedIndoorBuilding(null);
            selectBuilding(b);
            router.push({
              pathname: '/(tabs)/map',
              params: { buildingId: String(b.building_id), directions: '1' },
            });
          }}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    overflow: 'hidden',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: 12.5,
    marginTop: 2,
    marginBottom: 12,
  },
  tabSwitcher: {
    flexDirection: 'row',
    borderRadius: Radius.lg,
    padding: 4,
    borderWidth: 1,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: Radius.md,
  },
  tabText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  bldgSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
    marginBottom: 12,
  },
  bldgSearchInput: {
    flex: 1,
    fontSize: 13.5,
  },
  catFilterRow: {
    gap: 8,
    paddingBottom: 14,
  },
  catChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  catChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tilesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
  },
  buildingTile: {
    width: '48.3%',
    borderRadius: 16,
    padding: 13,
    justifyContent: 'space-between',
    minHeight: 168,
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  tileCodeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
  },
  tileCodeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  tileFloorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
  },
  tileFloorText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  tileCenterBody: {
    marginBottom: 10,
  },
  tileIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  tileTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    lineHeight: 18,
  },
  tileCategory: {
    fontSize: 10.5,
    fontWeight: '600',
    marginTop: 3,
    textTransform: 'uppercase',
  },
  tileFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tileFooterCta: {
    fontSize: 11,
    fontWeight: '700',
  },
  clinicBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    gap: 11,
  },
  clinicIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clinicTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  clinicSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  facilitiesList: {
    gap: 10,
  },
  facCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.lg,
    padding: 13,
    borderWidth: 1,
    gap: 12,
  },
  facIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  facBody: {
    flex: 1,
  },
  facName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  facCategory: {
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 2,
  },
  facHours: {
    fontSize: 11,
    marginTop: 3,
  },
  mapPinCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
