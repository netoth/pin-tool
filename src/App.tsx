import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { NotesPage } from './pages/NotesPage';
import { NoteEditorPage } from './pages/NoteEditorPage';
import { BoardPage } from './pages/BoardPage';
import { Toaster } from './lib/toast';

export function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<NotesPage />} />
        <Route path="/note/:id" element={<NoteEditorPage />} />
        <Route path="/board/:id" element={<BoardPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </HashRouter>
  );
}
