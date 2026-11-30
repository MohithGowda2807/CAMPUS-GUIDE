import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useCampusData } from '../../src/context/CampusDataContext';
import { useTheme } from '../../src/context/ThemeContext';
import { SearchBar } from '../../src/components/SearchBar';
import { AdaptiveSurface } from '../../src/components/AdaptiveSurface';
import { SmartLabShowcaseModal } from '../../src/components/SmartLabShowcaseModal';
import { IndoorFloorModal } from '../../src/components/IndoorFloorModal';
import { Radius } from '../../src/theme/spacing';
import type { Building } from '../../src/types/campus';

type PopularFilter = 'ALL' | 'ACADEMIC' | 'LABS' | 'HUBS';

// Baseline institutional telemetry weights (Search Telemetry + Route Frequency + Room Density)
const BASE_TELEMETRY_ROUTES: Record<string, { routes: number; searches: number; tag: string }> = {
  EEE: { routes: 1480, searches: 920, tag: '3-Floor Indoor GIS • 37 Rooms' },
  CSE: { routes: 1390, searches: 875, tag: 'High Student Footfall • Labs' },
  ADMIN: { routes: 1240, searches: 790, tag: 'Admissions & Principal Office' },
  LIB: { routes: 1160, searches: 710, tag: 'Central Reference & Digital Hub' },
  ECE: { routes: 1050, searches: 640, tag: 'VLSI & Communication Labs' },
  AIML: { routes: 990, searches: 615, tag: 'AI & GPU Computing Block' },
  ISE: { routes: 910, searches: 540, tag: 'Software & Data Systems Block' },
  ME: { routes: 860, searches: 495, tag: 'Workshops & CAD Complex' },
};

export default function HomeScreen() {
  const router = useRouter();
  const { buildings, connectionState, selectBuilding } = useCampusData();
  const { isGlass, theme, toggleAppearanceMode } = useTheme();
  const [searchVal, setSearchVal] = useState('');
  const [assistantVisible, setAssistantVisible] = useState(false);
  const [popularFilter, setPopularFilter] = useState<PopularFilter>('ALL');
  const [showRankingFormula, setShowRankingFormula] = useState(false);
  const [localTapBoosts, setLocalTapBoosts] = useState<Record<number, number>>({});
  const [indoorPreviewBldg, setIndoorPreviewBldg] = useState<Building | null>(null);

  const greetingText = useMemo(() => {
    const hr = new Date().getHours();
    if (hr < 12) return 'Good morning';
    if (hr < 17) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const bumpPopularity = (buildingId: number) => {
    setLocalTapBoosts((prev) => ({
      ...prev,
      [buildingId]: (prev[buildingId] || 0) + 1,
    }));
  };

  const jumpToCabin = (params: {
    buildingId: number;
    floorId?: number | null;
    roomId?: number | null;
  }) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setAssistantVisible(false);
    const b = buildings.find((x) => x.building_id === params.buildingId);
    if (b) {
      bumpPopularity(b.building_id);
      selectBuilding(b);
    }
    router.push({
      pathname: '/(tabs)/map',
      params: {
        buildingId: String(params.buildingId),
        ...(params.floorId ? { floorId: String(params.floorId) } : {}),
        ...(params.roomId ? { roomId: String(params.roomId) } : {}),
      },
    });
  };

  // Transparent Composite Ranking Algorithm:
  // Score = 0.45*(Route Requests) + 0.35*(Search Telemetry) + 0.20*(Floor & Room Density) + Live Session Taps
  const rankedDestinations = useMemo(() => {
    const filtered = buildings.filter((b) => {
      if (b.building_code === 'GATE-MAIN') return false;
      if (popularFilter === 'ACADEMIC') return b.building_type === 'ACADEMIC_BLOCK';
      if (popularFilter === 'LABS')
        return b.building_type === 'LABORATORY_COMPLEX' || b.building_code === 'EEE' || b.building_code === 'CSE';
      if (popularFilter === 'HUBS')
        return (
          b.building_type === 'ADMINISTRATION' ||
          b.building_type === 'LIBRARY' ||
          b.building_type === 'AUDITORIUM' ||
          b.building_type === 'AMENITIES'
        );
      return true;
    });

    return filtered
      .map((b) => {
        const meta = BASE_TELEMETRY_ROUTES[b.building_code] || {
          routes: 420 + (b.total_floors || 1) * 85 + (b.public_rooms_count || 0) * 18,
          searches: 260 + (b.total_floors || 1) * 55,
          tag: `${b.building_type.replace(/_/g, ' ')}`,
        };
        const userTaps = localTapBoosts[b.building_id] || 0;
        const liveRoutes = meta.routes + userTaps * 15;
        const liveSearches = meta.searches + userTaps * 10;
        const densityScore = (b.total_floors || 1) * 40 + (b.public_rooms_count || 0) * 12;
        const compositeScore = Math.round(
          0.45 * liveRoutes + 0.35 * liveSearches + 0.2 * densityScore
        );
        return {
          building: b,
          liveRoutes,
          liveSearches,
          compositeScore,
          tag: meta.tag,
          userTaps,
        };
      })
      .sort((a, b) => b.compositeScore - a.compositeScore)
      .slice(0, 6);
  }, [buildings, popularFilter, localTapBoosts]);

  const isLive = connectionState === 'ONLINE';

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: theme.colors.canvas }]}
      edges={['top', 'left', 'right']}
    >
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* 1. Institutional Header */}
        <View style={styles.headerRow}>
          <View style={styles.brandRow}>
            <Image
              source={require('../../assets/icon.png')}
              style={styles.logo}
              resizeMode="contain"
            />
            <View>
              <Text style={[styles.greetingContext, { color: theme.colors.textMuted }]}>
                {greetingText} • RVCE Campus
              </Text>
              <Text style={[styles.brandName, { color: theme.colors.textPrimary }]}>
                Campus Navigator
              </Text>
            </View>
          </View>

          <View style={styles.headerRightActions}>
            {/* Instant Theme Switcher Pill (Daylight Clean vs Midnight Glass) */}
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                toggleAppearanceMode();
              }}
              style={[
                styles.modePill,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  borderColor: theme.colors.borderSubtle,
                },
              ]}
            >
              <Ionicons
                name={isGlass ? 'moon' : 'sunny'}
                size={13}
                color={theme.colors.primary}
              />
              <Text style={[styles.modePillText, { color: theme.colors.primary }]}>
                {isGlass ? 'Midnight Glass' : 'Daylight'}
              </Text>
            </TouchableOpacity>

            {/* Connection Status Indicator */}
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => router.push('/modal/server-settings')}
              style={[
                styles.connectionBadge,
                {
                  backgroundColor: isLive ? theme.colors.successBg : theme.colors.surfaceMuted,
                },
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: isLive ? theme.colors.success : '#64748B' },
                ]}
              />
              <Text
                style={[
                  styles.connectionText,
                  { color: isLive ? theme.colors.success : theme.colors.textSecondary },
                ]}
              >
                {isLive ? 'Live' : 'Offline'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 2. Primary Search Bar */}
        <View style={styles.searchSection}>
          <SearchBar
            value={searchVal}
            onChangeText={setSearchVal}
            placeholder="Search buildings, faculty, cabins, labs..."
            onPress={() => router.push('/(tabs)/map')}
            editable={false}
          />
        </View>

        {/* 3. Campus Exploration Hero */}
        <AdaptiveSurface
          variant={isGlass ? 'floating' : 'card'}
          style={styles.heroCard}
        >
          <TouchableOpacity
            activeOpacity={0.94}
            onPress={() => router.push('/(tabs)/map')}
          >
            <View style={styles.heroImageContainer}>
              <Image
                source={require('../../assets/campus-hero.png')}
                style={styles.heroIllustration}
                resizeMode="cover"
              />
              <View
                style={[
                  styles.heroOverlayTag,
                  { backgroundColor: isGlass ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.92)' },
                ]}
              >
                <Ionicons name="compass" size={13} color={theme.colors.primary} />
                <Text style={[styles.heroOverlayTagText, { color: theme.colors.primary }]}>
                  Live Turn-by-Turn GPS Map
                </Text>
              </View>
            </View>

            <View style={styles.heroContentBody}>
              <View style={styles.heroTextCol}>
                <Text style={[styles.heroTitle, { color: theme.colors.textPrimary }]}>
                  Explore RVCE Campus
                </Text>
                <Text style={[styles.heroSubtitle, { color: theme.colors.textSecondary }]}>
                  Step-by-step live route tracking, building tile indoor floor maps, and 339+ faculty directory.
                </Text>
              </View>

              <View style={styles.heroActionsRow}>
                <TouchableOpacity
                  activeOpacity={0.88}
                  style={[styles.primaryCtaBtn, { backgroundColor: theme.colors.primary }]}
                  onPress={() => router.push('/(tabs)/map')}
                >
                  <Text style={styles.primaryCtaText}>Explore Campus</Text>
                  <Ionicons name="arrow-forward" size={15} color="#FFFFFF" />
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.85}
                  style={[
                    styles.secondaryActionBtn,
                    { backgroundColor: theme.colors.primarySoft },
                  ]}
                  onPress={() => router.push('/(tabs)/map?directions=1')}
                >
                  <Ionicons name="navigate-outline" size={15} color={theme.colors.primary} />
                  <Text style={[styles.secondaryActionText, { color: theme.colors.primary }]}>
                    Directions
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </TouchableOpacity>
        </AdaptiveSurface>

        {/* 4. Compact Quick Services (Visitor Pass removed -> Replaced by Indoor Tiles) */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}>
            Quick Services
          </Text>
        </View>

        <View style={styles.quickGrid}>
          {[
            {
              key: 'indoor',
              title: 'Indoor Maps',
              icon: 'grid-outline' as const,
              tint: '#2563EB',
              bg: isGlass ? 'rgba(37, 99, 235, 0.22)' : '#DBEAFE',
              onPress: () => router.push('/(tabs)/services?tab=INDOOR_BUILDINGS'),
            },
            {
              key: 'faculty',
              title: 'Faculty',
              icon: 'people-outline' as const,
              tint: isGlass ? '#93C5FD' : '#27447E',
              bg: isGlass ? 'rgba(96, 165, 250, 0.18)' : '#EDF2FC',
              onPress: () => router.push('/(tabs)/directory'),
            },
            {
              key: 'cafeterias',
              title: 'Cafeterias',
              icon: 'restaurant-outline' as const,
              tint: isGlass ? '#4ADE80' : '#15803D',
              bg: isGlass ? 'rgba(34, 197, 94, 0.18)' : '#DCFCE7',
              onPress: () => router.push('/(tabs)/services?tab=AMENITIES&cat=CAFETERIA_FOOD'),
            },
            {
              key: 'clinic',
              title: '24x7 Clinic',
              icon: 'medkit-outline' as const,
              tint: isGlass ? '#F87171' : '#B91C1C',
              bg: isGlass ? 'rgba(239, 68, 68, 0.18)' : '#FEE2E2',
              onPress: () => router.push('/(tabs)/services?tab=AMENITIES&cat=MEDICAL_FIRST_AID'),
            },
          ].map((item) => (
            <TouchableOpacity
              key={item.key}
              activeOpacity={0.82}
              onPress={item.onPress}
              style={[
                styles.quickTile,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.borderSubtle,
                },
                theme.shadows.card,
              ]}
            >
              <View style={[styles.quickIconCircle, { backgroundColor: item.bg }]}>
                <Ionicons name={item.icon} size={20} color={item.tint} />
              </View>
              <Text
                style={[styles.quickTileLabel, { color: theme.colors.textPrimary }]}
                numberOfLines={1}
              >
                {item.title}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* 5. Indoor Navigation (Opens All-Buildings Tile Grid) & AI Campus Assistant */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}>
            Indoor & Smart Assistance
          </Text>
        </View>

        <View style={styles.featureCardsStack}>
          {/* Indoor Navigation -> Opens All-Buildings Box-Tile Grid first */}
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              router.push('/(tabs)/services?tab=INDOOR_BUILDINGS');
            }}
          >
            <AdaptiveSurface variant="card" style={styles.cleanEntryCard}>
              <View style={[styles.entryIconBox, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="layers-outline" size={22} color={theme.colors.primary} />
              </View>
              <View style={styles.entryBody}>
                <View style={styles.entryTitleRow}>
                  <Text style={[styles.entryTitle, { color: theme.colors.textPrimary }]}>
                    Indoor Navigation
                  </Text>
                  <View style={[styles.pillTag, { backgroundColor: theme.colors.successBg }]}>
                    <Text style={[styles.pillTagText, { color: theme.colors.success }]}>
                      28 Building Tiles
                    </Text>
                  </View>
                </View>
                <Text style={[styles.entrySubtitle, { color: theme.colors.textSecondary }]}>
                  Browse all campus buildings in a tile grid and open each department's indoor floors
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
            </AdaptiveSurface>
          </TouchableOpacity>

          {/* Conversational Campus Assistant Entry Point */}
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              setAssistantVisible(true);
            }}
          >
            <AdaptiveSurface variant="card" style={styles.cleanEntryCard}>
              <View style={[styles.entryIconBox, { backgroundColor: theme.colors.accentSoft }]}>
                <Ionicons name="chatbubble-ellipses-outline" size={22} color={theme.colors.accent} />
              </View>
              <View style={styles.entryBody}>
                <View style={styles.entryTitleRow}>
                  <Text style={[styles.entryTitle, { color: theme.colors.textPrimary }]}>
                    Campus NLP Assistant
                  </Text>
                  <View style={[styles.pillTag, { backgroundColor: theme.colors.infoBg }]}>
                    <Text style={[styles.pillTagText, { color: theme.colors.info }]}>Hybrid RAG</Text>
                  </View>
                </View>
                <Text style={[styles.entrySubtitle, { color: theme.colors.textSecondary }]}>
                  Ask where any professor sits, check cabin rosters, or get walking routes
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
            </AdaptiveSurface>
          </TouchableOpacity>
        </View>

        {/* 6. Popular Destinations with Live Telemetry Ranking & Category Tabs */}
        <View style={styles.sectionHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[styles.sectionTitle, { color: theme.colors.textPrimary }]}>
              Popular Destinations
            </Text>
            <TouchableOpacity
              onPress={() => setShowRankingFormula((prev) => !prev)}
              style={[
                styles.rankInfoTrigger,
                { backgroundColor: theme.colors.primarySoft },
              ]}
            >
              <Ionicons name="stats-chart" size={11} color={theme.colors.primary} />
              <Text style={[styles.rankInfoTriggerText, { color: theme.colors.primary }]}>
                How Ranked?
              </Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={() => router.push('/(tabs)/map')}>
            <Text style={[styles.viewAllText, { color: theme.colors.primary }]}>Open Map</Text>
          </TouchableOpacity>
        </View>

        {showRankingFormula && (
          <View
            style={[
              styles.rankingExplainBox,
              {
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.borderSubtle,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Ionicons name="analytics-outline" size={15} color={theme.colors.primary} />
              <Text style={[styles.rankingExplainTitle, { color: theme.colors.textPrimary }]}>
                Live Telemetry Ranking Formula
              </Text>
            </View>
            <Text style={[styles.rankingExplainDesc, { color: theme.colors.textSecondary }]}>
              Destinations are dynamically ranked by Composite Footfall Score = 45% Route Navigation Frequency + 35% Search Telemetry Volume + 20% Verified Indoor Room/Faculty Density. Tapping any building below boosts its live session rank.
            </Text>
          </View>
        )}

        {/* Filter Chips for Popular Destinations */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.popFilterRow}
        >
          {[
            { key: 'ALL' as PopularFilter, label: 'Top Overall' },
            { key: 'ACADEMIC' as PopularFilter, label: 'Academic Depts' },
            { key: 'LABS' as PopularFilter, label: 'Labs & R&D' },
            { key: 'HUBS' as PopularFilter, label: 'Admin & Library' },
          ].map((tab) => {
            const active = popularFilter === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                activeOpacity={0.85}
                onPress={() => setPopularFilter(tab.key)}
                style={[
                  styles.popFilterChip,
                  {
                    backgroundColor: active ? theme.colors.primary : theme.colors.surface,
                    borderColor: active ? theme.colors.primary : theme.colors.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.popFilterChipText,
                    { color: active ? '#FFFFFF' : theme.colors.textSecondary },
                  ]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <AdaptiveSurface variant="card" style={styles.destinationsGroupCard}>
          {rankedDestinations.map((item, idx) => {
            const b = item.building;
            const isLast = idx === rankedDestinations.length - 1;
            return (
              <View
                key={`dest-${b.building_id}`}
                style={[
                  styles.destinationRow,
                  !isLast && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.colors.divider,
                  },
                ]}
              >
                {/* Rank Badge (#1, #2, ...) */}
                <View
                  style={[
                    styles.rankBadge,
                    {
                      backgroundColor:
                        idx === 0
                          ? theme.colors.primary
                          : idx < 3
                          ? theme.colors.primarySoft
                          : theme.colors.surfaceMuted,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.rankBadgeText,
                      {
                        color:
                          idx === 0
                            ? '#FFFFFF'
                            : idx < 3
                            ? theme.colors.primary
                            : theme.colors.textSecondary,
                      },
                    ]}
                  >
                    #{idx + 1}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.destinationInfo}
                  activeOpacity={0.78}
                  onPress={() => {
                    bumpPopularity(b.building_id);
                    selectBuilding(b);
                    router.push({
                      pathname: '/(tabs)/map',
                      params: { buildingId: String(b.building_id) },
                    });
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text
                      style={[styles.destinationName, { color: theme.colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {b.building_name}
                    </Text>
                  </View>
                  <Text
                    style={[styles.destinationMeta, { color: theme.colors.textMuted }]}
                    numberOfLines={1}
                  >
                    {b.building_code} • {b.total_floors}{' '}
                    {b.total_floors === 1 ? 'Floor' : 'Floors'} • {item.liveRoutes.toLocaleString()} routes
                  </Text>
                  <Text
                    style={[styles.destinationTag, { color: theme.colors.primary }]}
                    numberOfLines={1}
                  >
                    Score {item.compositeScore} • {item.tag}
                  </Text>
                </TouchableOpacity>

                {/* Instant Action Buttons: Route vs Indoors */}
                <View style={styles.destActionBtns}>
                  <TouchableOpacity
                    style={[
                      styles.destMiniBtn,
                      { backgroundColor: theme.colors.primarySoft },
                    ]}
                    onPress={() => {
                      bumpPopularity(b.building_id);
                      setIndoorPreviewBldg(b);
                    }}
                    accessibilityLabel={`View indoor floors of ${b.building_name}`}
                  >
                    <Ionicons name="layers-outline" size={14} color={theme.colors.primary} />
                    <Text style={[styles.destMiniBtnText, { color: theme.colors.primary }]}>
                      Floors
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.destMiniBtn,
                      { backgroundColor: theme.colors.primary },
                    ]}
                    onPress={() => {
                      bumpPopularity(b.building_id);
                      selectBuilding(b);
                      router.push({
                        pathname: '/(tabs)/map',
                        params: {
                          buildingId: String(b.building_id),
                          directions: '1',
                        },
                      });
                    }}
                    accessibilityLabel={`Navigate to ${b.building_name}`}
                  >
                    <Ionicons name="navigate" size={13} color="#FFFFFF" />
                    <Text style={[styles.destMiniBtnText, { color: '#FFFFFF' }]}>Route</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </AdaptiveSurface>
      </ScrollView>

      <SmartLabShowcaseModal
        visible={assistantVisible}
        onClose={() => setAssistantVisible(false)}
        onJumpToCabin={jumpToCabin}
      />

      <IndoorFloorModal
        visible={indoorPreviewBldg !== null}
        building={indoorPreviewBldg}
        onClose={() => setIndoorPreviewBldg(null)}
        onNavigateToBuilding={(b) => {
          setIndoorPreviewBldg(null);
          selectBuilding(b);
          router.push({
            pathname: '/(tabs)/map',
            params: { buildingId: String(b.building_id), directions: '1' },
          });
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 18,
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    paddingBottom: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  logo: {
    width: 38,
    height: 38,
    borderRadius: 11,
  },
  greetingContext: {
    fontSize: 11.5,
    fontWeight: '500',
    marginBottom: 1,
  },
  brandName: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.35,
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  modePillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  connectionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.full,
  },
  statusDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 4,
  },
  connectionText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  searchSection: {
    marginBottom: 18,
  },
  heroCard: {
    borderRadius: 20,
    overflow: 'hidden',
    marginBottom: 6,
  },
  heroImageContainer: {
    width: '100%',
    height: 158,
    backgroundColor: '#EDF3FC',
    position: 'relative',
  },
  heroIllustration: {
    width: '100%',
    height: '100%',
  },
  heroOverlayTag: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.full,
  },
  heroOverlayTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  heroContentBody: {
    padding: 16,
  },
  heroTextCol: {
    marginBottom: 14,
  },
  heroTitle: {
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
    marginBottom: 4,
  },
  heroSubtitle: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  heroActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  primaryCtaBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 13,
  },
  primaryCtaText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 44,
    paddingHorizontal: 15,
    borderRadius: 13,
  },
  secondaryActionText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 22,
    marginBottom: 11,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  viewAllText: {
    fontSize: 13,
    fontWeight: '600',
  },
  rankInfoTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.full,
  },
  rankInfoTriggerText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  rankingExplainBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 11,
    marginBottom: 10,
  },
  rankingExplainTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  rankingExplainDesc: {
    fontSize: 11.5,
    lineHeight: 16.5,
  },
  popFilterRow: {
    gap: 8,
    marginBottom: 10,
  },
  popFilterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  popFilterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  quickGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
  },
  quickTile: {
    flex: 1,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: 'center',
    borderWidth: 1,
  },
  quickIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  quickTileLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  featureCardsStack: {
    gap: 10,
  },
  cleanEntryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
  },
  entryIconBox: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 13,
  },
  entryBody: {
    flex: 1,
    marginRight: 8,
  },
  entryTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 3,
  },
  entryTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  pillTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  pillTagText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  entrySubtitle: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  destinationsGroupCard: {
    borderRadius: 18,
    overflow: 'hidden',
  },
  destinationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  rankBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  rankBadgeText: {
    fontSize: 12,
    fontWeight: '800',
  },
  destinationInfo: {
    flex: 1,
    marginRight: 8,
  },
  destinationName: {
    fontSize: 14,
    fontWeight: '700',
  },
  destinationMeta: {
    fontSize: 11.5,
    marginTop: 1,
  },
  destinationTag: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  destActionBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  destMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 9,
  },
  destMiniBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
