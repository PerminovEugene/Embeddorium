interface AddButtonProps {
  text: string;
  onClick: () => void;
}

const AddButton: React.FC<AddButtonProps> = ({ text, onClick }) => (
  <button
    onClick={onClick}
    className="px-4 py-2 rounded-md bg-accent text-surface-app font-semibold hover:bg-accent transition-colors duration-200 cursor-pointer"
  >
    {text}
  </button>
);
export default AddButton;
