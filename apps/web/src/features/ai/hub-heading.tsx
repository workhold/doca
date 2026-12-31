import type { Server } from "lucide-react";
export function SectionHeading({
  icon: Icon,
  title,
  help,
  action,
}: {
  icon: typeof Server;
  title: string;
  help?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="ai-hub-section-heading">
      <div className="ai-hub-section-title">
        <span className="ai-hub-section-icon">
          <Icon size={18} />
        </span>
        <div>
          <h3>{title}</h3>
          {help && <p className="subtle">{help}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}
