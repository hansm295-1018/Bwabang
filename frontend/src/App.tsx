import { Route, Routes } from 'react-router-dom';
import ComparePage from './pages/ComparePage';
import HomePage from './pages/HomePage';
import NewRoomPage from './pages/NewRoomPage';
import ProjectPage from './pages/ProjectPage';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/rooms/new" element={<NewRoomPage />} />
      <Route path="/rooms/:projectId" element={<ProjectPage />} />
      <Route path="/compare" element={<ComparePage />} />
    </Routes>
  );
}
