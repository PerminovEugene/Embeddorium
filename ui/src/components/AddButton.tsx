interface AddButtonProps {
  text: string;
  onClick: () => void;
}

const AddButton: React.FC<AddButtonProps> = ({ text, onClick }) => (
  <button
    onClick={onClick}
    className="px-4 py-2 rounded-md border border-accent/40 bg-accent/15 text-accent font-semibold hover:bg-accent/25 transition-colors duration-200 cursor-pointer"
  >
    {text}
  </button>
);
export default AddButton;
