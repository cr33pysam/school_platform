import { useState } from 'react';

function App() {
  const [result, setResult] = useState(null);

  async function checkServer() {
    try {
      const res = await fetch('/api/ping');
      const data = await res.json();
      setResult(JSON.stringify(data));
    } catch (err) {
      setResult('Ошибка: ' + err.message);
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center">
      <h1 className="text-3xl font-bold mb-4">КлассКит</h1>
      <button
        className="px-4 py-3 bg-blue-600 text-white rounded-lg text-lg"
        onClick={checkServer}
      >
        Проверить сервер
      </button>
      {result && <p className="mt-4 text-gray-700">{result}</p>}
    </div>
  );
}

export default App;
