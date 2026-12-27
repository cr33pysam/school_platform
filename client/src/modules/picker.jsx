function Setup() {
  return <p className="text-gray-500">Настроек нет</p>;
}

function Student({ result }) {
  const name =
    result && result.result
      ? (result.members || []).find((m) => m.id === result.result.pickedId)?.name
      : null;
  if (!name) return <p className="text-gray-500">Ждём результат...</p>;
  return (
    <div className="bg-white rounded-xl p-8 shadow-sm text-center">
      <p className="text-sm text-gray-500 mb-2">Выбран</p>
      <p className="text-4xl font-bold">{name}</p>
    </div>
  );
}

function Result({ result, members }) {
  const name = result ? (members || []).find((m) => m.id === result.pickedId)?.name : null;
  return (
    <div className="bg-white rounded-xl p-8 shadow-sm text-center">
      <p className="text-sm text-gray-500 mb-2">Выбран</p>
      <p className="text-4xl font-bold">{name || '—'}</p>
    </div>
  );
}

export default { Setup, Student, Result };
