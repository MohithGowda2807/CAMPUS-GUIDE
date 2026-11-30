import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../src/context/ThemeContext';

export default function TabLayout() {
  const { isGlass, theme } = useTheme();

  const renderIcon = (
    focused: boolean,
    color: string,
    activeName: keyof typeof Ionicons.glyphMap,
    inactiveName: keyof typeof Ionicons.glyphMap
  ) => (
    <View
      style={[
        styles.iconWrap,
        focused && {
          backgroundColor: isGlass ? 'rgba(96, 165, 250, 0.18)' : theme.colors.primarySoft,
        },
      ]}
    >
      <Ionicons name={focused ? activeName : inactiveName} size={20} color={color} />
    </View>
  );

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        lazy: true,
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.textMuted,
        tabBarStyle: {
          backgroundColor: isGlass ? '#0F172A' : theme.colors.surface,
          borderTopColor: isGlass
            ? 'rgba(96, 165, 250, 0.22)'
            : theme.colors.borderSubtle,
          borderTopWidth: 1,
          height: 62,
          paddingBottom: 8,
          paddingTop: 6,
          elevation: 8,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginTop: 1,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, focused }) =>
            renderIcon(focused, color as string, 'home', 'home-outline'),
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: 'Explore',
          tabBarIcon: ({ color, focused }) =>
            renderIcon(focused, color as string, 'compass', 'compass-outline'),
        }}
      />
      <Tabs.Screen
        name="directory"
        options={{
          title: 'Faculty',
          tabBarIcon: ({ color, focused }) =>
            renderIcon(focused, color as string, 'people', 'people-outline'),
        }}
      />
      <Tabs.Screen
        name="services"
        options={{
          title: 'Indoors',
          tabBarIcon: ({ color, focused }) =>
            renderIcon(focused, color as string, 'grid', 'grid-outline'),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Account',
          tabBarIcon: ({ color, focused }) =>
            renderIcon(focused, color as string, 'person', 'person-outline'),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconWrap: {
    width: 44,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
