import { ChevronRightIcon } from "../../mcp-apps/ui/icons";

/** A quiet row in Work's Agenda that leads to a page of its own (To sort, the task review): its words and a chevron. */
export function WorkOpenRow({
  label,
  onOpen,
}: {
  label: string;
  onOpen: () => void;
}) {
  return (
    <div className="work-unsorted-open-row">
      <button type="button" className="work-unsorted-open" onClick={onOpen}>
        {label}
        <ChevronRightIcon />
      </button>
    </div>
  );
}
