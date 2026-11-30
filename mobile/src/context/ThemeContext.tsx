import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { Platform, ViewStyle } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type AppearanceMode = 'CLEAN_MODERN' | 'GLASS_EXPERIENCE';

const APPEARANCE_STORAGE_KEY = 'rvce_appearance_mode_v1';

export interface ThemeTokens {
  mode: AppearanceMode;
  isGlass: boolean;
  colors: {
    canvas: string;
    canvasSecondary: string;
    surface: string;
    surfaceMuted: string;
    surfaceFloating: string;
    surfaceFloatingBorder: string;
    primary: string;
    primaryLight: string;
    primarySoft: string;
    accent: string;
    accentSoft: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    borderSubtle: string;
    divider: string;
    success: string;
    successBg: string;
    warning: string;
    warningBg: string;
    danger: string;
    dangerBg: string;
    info: string;
    infoBg: string;
  };
  shadows: {
    card: ViewStyle;
    floating: ViewStyle;
    sheet: ViewStyle;
  };
}

const CLEAN_MODERN_TOKENS: ThemeTokens = {
  mode: 'CLEAN_MODERN',
  isGlass: false,
  colors: {
    canvas: '#F7F8FA',
    canvasSecondary: '#F1F4F9',
    surface: '#FFFFFF',
    surfaceMuted: '#F3F5F8',
    surfaceFloating: '#FFFFFF',
    surfaceFloatingBorder: 'rgba(15, 23, 42, 0.07)',
    primary: '#27447E',
    primaryLight: '#3B63B8',
    primarySoft: '#EDF2FC',
    accent: '#2563EB',
    accentSoft: '#EFF6FF',
    textPrimary: '#111827',
    textSecondary: '#4B5563',
    textMuted: '#6B7280',
    borderSubtle: 'rgba(15, 23, 42, 0.06)',
    divider: 'rgba(15, 23, 42, 0.05)',
    success: '#15803D',
    successBg: '#DCFCE7',
    warning: '#B45309',
    warningBg: '#FEF3C7',
    danger: '#B91C1C',
    dangerBg: '#FEE2E2',
    info: '#1D4ED8',
    infoBg: '#DBEAFE',
  },
  shadows: {
    card: Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.05,
        shadowRadius: 14,
      },
      android: {
        elevation: 2,
      },
      default: {},
    }) as ViewStyle,
    floating: Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.09,
        shadowRadius: 20,
      },
      android: {
        elevation: 6,
      },
      default: {},
    }) as ViewStyle,
    sheet: Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: -6 },
        shadowOpacity: 0.1,
        shadowRadius: 22,
      },
      android: {
        elevation: 14,
      },
      default: {},
    }) as ViewStyle,
  },
};

const GLASS_EXPERIENCE_TOKENS: ThemeTokens = {
  mode: 'GLASS_EXPERIENCE',
  isGlass: true,
  colors: {
    canvas: '#0B1120',
    canvasSecondary: '#111827',
    surface: '#152238',
    surfaceMuted: '#1E2D4A',
    surfaceFloating: 'rgba(17, 29, 53, 0.85)',
    surfaceFloatingBorder: 'rgba(96, 165, 250, 0.30)',
    primary: '#60A5FA',
    primaryLight: '#93C5FD',
    primarySoft: 'rgba(96, 165, 250, 0.18)',
    accent: '#38BDF8',
    accentSoft: 'rgba(56, 189, 248, 0.16)',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    borderSubtle: 'rgba(148, 163, 184, 0.20)',
    divider: 'rgba(148, 163, 184, 0.14)',
    success: '#4ADE80',
    successBg: 'rgba(34, 197, 94, 0.18)',
    warning: '#FBBF24',
    warningBg: 'rgba(245, 158, 11, 0.18)',
    danger: '#F87171',
    dangerBg: 'rgba(239, 68, 68, 0.18)',
    info: '#38BDF8',
    infoBg: 'rgba(56, 189, 248, 0.18)',
  },
  shadows: {
    card: Platform.select({
      ios: {
        shadowColor: '#020617',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.35,
        shadowRadius: 16,
      },
      android: {
        elevation: 4,
      },
      default: {},
    }) as ViewStyle,
    floating: Platform.select({
      ios: {
        shadowColor: '#020617',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.45,
        shadowRadius: 24,
      },
      android: {
        elevation: 8,
      },
      default: {},
    }) as ViewStyle,
    sheet: Platform.select({
      ios: {
        shadowColor: '#020617',
        shadowOffset: { width: 0, height: -8 },
        shadowOpacity: 0.45,
        shadowRadius: 26,
      },
      android: {
        elevation: 16,
      },
      default: {},
    }) as ViewStyle,
  },
};

interface ThemeContextValue {
  mode: AppearanceMode;
  isGlass: boolean;
  theme: ThemeTokens;
  setAppearanceMode: (mode: AppearanceMode) => Promise<void>;
  toggleAppearanceMode: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'CLEAN_MODERN',
  isGlass: false,
  theme: CLEAN_MODERN_TOKENS,
  setAppearanceMode: async () => {},
  toggleAppearanceMode: async () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<AppearanceMode>('CLEAN_MODERN');

  useEffect(() => {
    AsyncStorage.getItem(APPEARANCE_STORAGE_KEY)
      .then((saved) => {
        if (saved === 'CLEAN_MODERN' || saved === 'GLASS_EXPERIENCE') {
          setMode(saved);
        }
      })
      .catch(() => {});
  }, []);

  const setAppearanceMode = async (next: AppearanceMode) => {
    setMode(next);
    try {
      await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, next);
    } catch {
      // Ignore persistence write failures
    }
  };

  const toggleAppearanceMode = async () => {
    const next: AppearanceMode = mode === 'CLEAN_MODERN' ? 'GLASS_EXPERIENCE' : 'CLEAN_MODERN';
    await setAppearanceMode(next);
  };

  const value = useMemo<ThemeContextValue>(() => {
    const theme = mode === 'GLASS_EXPERIENCE' ? GLASS_EXPERIENCE_TOKENS : CLEAN_MODERN_TOKENS;
    return {
      mode,
      isGlass: mode === 'GLASS_EXPERIENCE',
      theme,
      setAppearanceMode,
      toggleAppearanceMode,
    };
  }, [mode]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
