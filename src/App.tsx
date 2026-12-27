import React from 'react';
import { ProntoProvider, usePronto } from './context/ProntoContext';
import { BookingScreen } from './components/screens/BookingScreen';
import { ConfirmationScreen } from './components/screens/ConfirmationScreen';
import { FollowBookingScreen } from './components/screens/FollowBookingScreen';
import { HomeScreen } from './components/screens/HomeScreen';
import { LoginScreen } from './components/screens/LoginScreen';
import { OwnerDashboard } from './components/screens/OwnerDashboard';
import { ReviewScreen } from './components/screens/ReviewScreen';
import { SmartMirrorScreen } from './components/screens/SmartMirrorScreen';
import { StyleSuggestionsScreen } from './components/screens/StyleSuggestionsScreen';

const ProntoRouter: React.FC = () => {
  const { route } = usePronto();

  switch (route) {
    case 'mirror':
      return <SmartMirrorScreen />;
    case 'suggestions':
      return <StyleSuggestionsScreen />;
    case 'booking':
      return <BookingScreen />;
    case 'confirmation':
      return <ConfirmationScreen />;
    case 'follow':
      return <FollowBookingScreen />;
    case 'review':
      return <ReviewScreen />;
    case 'login':
      return <LoginScreen />;
    case 'owner':
      return <OwnerDashboard />;
    case 'home':
    default:
      return <HomeScreen />;
  }
};

export default function App() {
  return (
    <ProntoProvider>
      <ProntoRouter />
    </ProntoProvider>
  );
}
