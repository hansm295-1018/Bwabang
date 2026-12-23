import { useLayoutEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import ComparePage from './pages/ComparePage';
import HomePage from './pages/HomePage';
import NewRoomPage from './pages/NewRoomPage';
import ProjectPage from './pages/ProjectPage';

export default function App() {
  const { pathname } = useLocation();
  // 다른 화면으로 넘어가면 맨 위에서 시작한다. 홈은 보던 위치를 스스로 맞춘다
  useLayoutEffect(() => { if (pathname !== '/') window.scrollTo(0, 0); }, [pathname]);

  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/rooms/new" element={<NewRoomPage />} />
      <Route path="/rooms/:projectId" element={<ProjectPage />} />
      <Route path="/compare" element={<ComparePage />} />
    </Routes>
  );
}
