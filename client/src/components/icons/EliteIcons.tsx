

type IconName = 'Orchestrator' | 'CommandCenter';

const EliteIcon = ({ name }: { name: IconName }) => {
  const icons: Record<IconName, React.ReactElement> = {
    Orchestrator: (
      <svg viewBox="0 0 24 24" fill="none" stroke="#E4E4E7" strokeWidth="1.35">
        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
      </svg>
    ),
    CommandCenter: (
      <svg viewBox="0 0 24 24" fill="none" stroke="#14B8A6" strokeWidth="1.35">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 6v6l4 2" />
      </svg>
    ),
  };

  return icons[name] || null;
};

export default EliteIcon;