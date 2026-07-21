interface RemoveButtonProps {
  text: string;
  onClick: () => void;
}

const RemoveButton: React.FC<RemoveButtonProps> = ({ text, onClick }) => (
  <button
    onClick={onClick}
    className="px-4 py-2 rounded-md bg-danger/15 text-danger font-semibold hover:bg-danger/25 transition-colors duration-200 cursor-pointer"
  >
    {text}
  </button>
);
export default RemoveButton;
