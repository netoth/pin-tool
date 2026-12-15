import { HashRouter, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { NotesPage } from './pages/NotesPage';
import { NoteEditorPage } from './pages/NoteEditorPage';
import { BoardPage } from './pages/BoardPage';
import { Toaster } from './lib/toast';
import { IncomingShareDialog } from './components/IncomingShareDialog';
import { UpdateBanner } from './components/UpdateBanner';
import { normalizePin } from './net/pairing';

function PairRoute() {
  const { pin } = useParams();
  const navigate = useNavigate();
  const initialPin = normalizePin(pin);
  if (!initialPin) return <Navigate to="/" replace />;
  return <NotesPage initialPairPin={initialPin} onPairLinkClose={() => navigate('/', { replace: true })} />;
}

export function App() {
  return (
    <HashRouter>
      <UpdateBanner />
      <Routes>
        <Route path="/" element={<NotesPage />} />
        <Route path="/note/:id" element={<NoteEditorPage />} />
        <Route path="/board/:id" element={<BoardPage />} />
        <Route path="/pair/:pin" element={<PairRoute />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <IncomingShareDialog />
      <Toaster />
    </HashRouter>
  );
}
