import { Routes, Route } from 'react-router-dom';
import Home from './pages/Home.jsx';
import Join from './pages/Join.jsx';
import Roster from './pages/Roster.jsx';
import ClassHome from './pages/ClassHome.jsx';
import Activity from './pages/Activity.jsx';
import Screen from './pages/Screen.jsx';
import History from './pages/History.jsx';
import Profile from './pages/Profile.jsx';
import TabBar from './components/TabBar.jsx';

function Placeholder() {
  return <div className="min-h-dvh bg-gray-50 p-6 text-gray-500">Страница в разработке</div>;
}

function App() {
  return (
    <div className="min-h-dvh bg-gray-50">
      <div className="pb-[72px]">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/join/:code" element={<Join />} />
          <Route path="/class/:id" element={<Placeholder />} />
          <Route path="/roster/:id" element={<Roster />} />
          <Route path="/activity/:id" element={<Activity />} />
          <Route path="/screen/:code" element={<Screen />} />
          <Route path="/history" element={<History />} />
          <Route path="/profile" element={<Profile />} />
        </Routes>
      </div>
      <TabBar />
    </div>
  );
}

export default App;
