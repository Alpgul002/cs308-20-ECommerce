import InventoryPage from "./InventoryPage.jsx";

// PDF item 11: the sales manager sets prices on the same product list the product manager uses.
export default function PriceManagementPage(props) {
  return <InventoryPage {...props} mode="prices" />;
}
