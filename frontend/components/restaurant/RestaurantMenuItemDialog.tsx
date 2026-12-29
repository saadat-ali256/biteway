"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, Check, ChevronDown, ChevronUp, Sparkles, Star, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CartSwitchConfirmDialog, useCartSwitchConfirmation } from "@/components/cart/CartSwitchConfirmDialog";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { addCartItemFromRestaurant, updateCartItem } from "@/services/cartService";
import { apiAssetUrl } from "@/services/apiClient";
import { useBodyScrollLock } from "@/utils/bodyScrollLock";
import type {
  CartCustomizationSelectionInput,
  CustomerCart,
  CustomizationCategoryType,
  PublicCustomizationGroup,
  RestaurantMenu,
  RestaurantMenuItem
} from "@/types/api";
import { calculateMenuPriceBreakdown, formatConfiguredDiscountPercent } from "@/utils/discount";
import "@/components/restaurant/customization-ui.css";

type Props = {
  menu: RestaurantMenu;
  item: RestaurantMenuItem;
  onClose: () => void;
  mode?: "add" | "edit" | "preview";
  editLineId?: string;
  initialSelections?: CartCustomizationSelectionInput[];
  initialQuantity?: number;
  initialSpecialInstructions?: string;
  onCartUpdated?: (cart: CustomerCart) => void;
};

const CATEGORY_LABELS: Record<CustomizationCategoryType, string> = {
  SIZE_VARIANT: "Size / Variant",
  TOPPING: "Extra Toppings",
  SAUCE: "Sauces & Dips",
  EXTRA_INGREDIENT: "Extra Ingredients",
  INGREDIENT_REMOVAL: "Removals",
  PREPARATION: "Preparation",
  SPICE_LEVEL: "Spice Level",
  DRINK: "Drink Options",
  SIDE_ITEM: "Side Items",
  CUSTOM: "Custom Options"
};

export function formatCustomizationCategory(type?: CustomizationCategoryType): string {
  return (type && CATEGORY_LABELS[type]) || "Custom Options";
}

function price(cents: number, isLahorePreview = false) {
  if (isLahorePreview) {
    return `PKR ${new Intl.NumberFormat("en-PK", { maximumFractionDigits: 2 }).format(cents / 100)}`;
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function buildInitialSelectionMap(
  groups: PublicCustomizationGroup[],
  initialSelections?: CartCustomizationSelectionInput[]
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  if (initialSelections && initialSelections.length > 0) {
    for (const sel of initialSelections) {
      map[sel.groupId] = [...(map[sel.groupId] ?? []), sel.optionId];
    }
    return map;
  }
  for (const group of groups) {
    const limit = group.selectionType === "SINGLE" ? 1 : group.maxSelections;
    const defaults = group.options
      .filter((o) => o.isDefault && o.isAvailable)
      .slice(0, limit)
      .map((o) => o.id);
    if (defaults.length) {
      map[group.id] = defaults;
    }
  }
  return map;
}

export function RestaurantMenuItemDialog({
  menu,
  item,
  onClose,
  mode = "add",
  editLineId,
  initialSelections,
  initialQuantity = 1,
  initialSpecialInstructions = "",
  onCartUpdated
}: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const cartSwitch = useCartSwitchConfirmation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const groups = useMemo(
    () => [...(item.customizationGroups ?? [])].sort((a, b) => a.displayOrder - b.displayOrder),
    [item.customizationGroups]
  );

  const [selectedByGroup, setSelectedByGroup] = useState<Record<string, string[]>>(() =>
    buildInitialSelectionMap(groups, initialSelections)
  );
  const [specialInstructions, setSpecialInstructions] = useState(initialSpecialInstructions);
  const [quantity, setQuantity] = useState(Math.max(1, Math.min(100, initialQuantity)));
  const [added, setAdded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [failedImage, setFailedImage] = useState(false);
  const [failedRestaurantLogo, setFailedRestaurantLogo] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useBodyScrollLock(true);

  const validationIssues = useMemo(() => {
    const issues: Record<string, string> = {};
    for (const group of groups) {
      const selected = selectedByGroup[group.id] ?? [];
      const minReq = group.isRequired ? Math.max(1, group.minSelections) : group.minSelections;
      const maxAllow = group.selectionType === "SINGLE" ? 1 : Math.max(1, group.maxSelections);
      if (selected.length < minReq) {
        issues[group.id] = minReq === 1 ? "Select an option to continue." : `Select at least ${minReq} options.`;
      } else if (selected.length > maxAllow) {
        issues[group.id] = `Select at most ${maxAllow} option${maxAllow === 1 ? "" : "s"}.`;
      } else {
        for (const optId of selected) {
          const opt = group.options.find((o) => o.id === optId);
          if (!opt || !opt.isAvailable) {
            issues[group.id] = `"${opt?.name ?? "Option"}" is currently unavailable.`;
            break;
          }
        }
      }
    }
    return issues;
  }, [groups, selectedByGroup]);

  const isConfigurationValid = Object.keys(validationIssues).length === 0;

  const selectedOptionObjects = useMemo(() => {
    const list: Array<{ group: PublicCustomizationGroup; option: PublicCustomizationGroup["options"][number] }> = [];
    for (const group of groups) {
      const picked = new Set(selectedByGroup[group.id] ?? []);
      for (const option of group.options) {
        if (picked.has(option.id)) {
          list.push({ group, option });
        }
      }
    }
    return list;
  }, [groups, selectedByGroup]);

  const customizationTotalCents = useMemo(
    () => selectedOptionObjects.reduce((sum, entry) => sum + entry.option.priceCents, 0),
    [selectedOptionObjects]
  );

  const configuredUnitBeforeDiscountCents = item.price + customizationTotalCents;
  const priceBreakdown = calculateMenuPriceBreakdown(configuredUnitBeforeDiscountCents, item.discountPercent, item.activeDeal);
  const unitPriceCents = priceBreakdown.itemDiscountedPriceCents;
  const totalPriceForQuantity = item.activeDeal?.discountType === "BUY_ONE_GET_ONE"
    ? (quantity - Math.floor(quantity / 2)) * unitPriceCents
    : quantity * priceBreakdown.finalPriceCents;

  function selectSingleOption(groupId: string, optionId: string) {
    setAdded(false);
    setError("");
    setSelectedByGroup((prev) => ({ ...prev, [groupId]: [optionId] }));
  }

  function toggleMultiOption(group: PublicCustomizationGroup, optionId: string) {
    setAdded(false);
    setError("");
    setSelectedByGroup((prev) => {
      const current = prev[group.id] ?? [];
      if (current.includes(optionId)) {
        return { ...prev, [group.id]: current.filter((id) => id !== optionId) };
      }
      if (current.length >= group.maxSelections) {
        setError(`You can select up to ${group.maxSelections} option${group.maxSelections === 1 ? "" : "s"} for ${group.name}.`);
        return prev;
      }
      return { ...prev, [group.id]: [...current, optionId] };
    });
  }

  function toSelectionPayload(): CartCustomizationSelectionInput[] {
    return selectedOptionObjects.map(({ group, option }) => ({
      groupId: group.id,
      optionId: option.id
    }));
  }

  async function submitAction() {
    setValidationAttempted(true);
    setError("");
    setNotice("");
    if (!isConfigurationValid) {
      const firstIssueGroupId = Object.keys(validationIssues)[0];
      const firstGroup = groups.find((g) => g.id === firstIssueGroupId);
      setError(firstGroup ? `${firstGroup.name}: ${validationIssues[firstIssueGroupId]}` : "Complete all required customization selections.");
      return;
    }

    if (mode === "preview") {
      setNotice(`Preview validated! Unit total ${price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)} × ${quantity} = ${price(totalPriceForQuantity, menu.restaurant.catalogPreview)}.`);
      return;
    }

    if (!user) {
      router.push("/login");
      return;
    }

    setAdding(true);
    try {
      const selections = toSelectionPayload();
      const instructions = specialInstructions.trim();
      if (mode === "edit" && editLineId) {
        const updatedCart = await updateCartItem(editLineId, {
          quantity,
          selections,
          specialInstructions: instructions
        });
        onCartUpdated?.(updatedCart);
        setNotice(`Updated ${item.name} in your cart.`);
        onClose();
        return;
      }

      const cart = await addCartItemFromRestaurant(
        item.id,
        quantity,
        menu.restaurant.id,
        menu.restaurant.name,
        cartSwitch.confirmSwitch,
        {
          ...(groups.length ? { selections } : {}),
          ...(instructions ? { specialInstructions: instructions } : {})
        }
      );
      if (!cart) return;
      onCartUpdated?.(cart);
      setAdded(true);
      setNotice(`${quantity} × ${item.name} added to your cart.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to update cart.");
    } finally {
      setAdding(false);
    }
  }

  const productImageUrl = item.imageUrl ? apiAssetUrl(item.imageUrl) : null;
  const restaurantLogoUrl = menu.restaurant.logoUrl ? apiAssetUrl(menu.restaurant.logoUrl) : null;
  const basePriceBreakdown = calculateMenuPriceBreakdown(item.price, item.discountPercent, item.activeDeal);
  const hasHeaderDiscount = basePriceBreakdown.finalPriceCents < item.price;
  const canOrder = mode === "preview" || (!menu.restaurant.catalogPreview && !item.isSuggested && menu.restaurant.isAvailable && item.isAvailable);

  return (
    <dialog
      ref={dialogRef}
      className="bw-custom-dialog"
      aria-labelledby="product-view-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="bw-custom-shell">
        <div className="bw-custom-topbar">
          <div className="bw-custom-drag-pill" aria-hidden="true" />
          <div className="bw-custom-topbar-row">
            <div className="bw-custom-topbar-meta">
              <span className="bw-custom-topbar-category">{item.category || "Menu"}{mode === "preview" ? " · PREVIEW" : ""}</span>
              <span className="bw-custom-topbar-title">{item.name}</span>
            </div>
            <button className="bw-custom-close" type="button" aria-label="Close customization modal" autoFocus onClick={onClose}>
              <X size={18} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="bw-custom-split">
          <div className={`bw-custom-hero${productImageUrl && !failedImage ? " has-image" : ""}`}>
            {item.isBestseller && (
              <span className="bw-chip bw-chip--bestseller bw-custom-hero-badge">
                <Star size={12} fill="currentColor" aria-hidden="true" /> Bestseller
              </span>
            )}
            {productImageUrl && !failedImage ? (
              <>
                <img className="bw-custom-hero-backdrop" src={productImageUrl} alt="" aria-hidden="true" />
                <img
                  className="bw-custom-hero-img"
                  src={productImageUrl}
                  alt={item.isSuggested ? item.imageAltText || item.name : item.name}
                  onError={() => setFailedImage(true)}
                />
              </>
            ) : (
              <div className="bw-custom-hero-fallback">
                <span aria-hidden="true">🍽️</span>
                {item.isSuggested && <small>Authentic product photo unavailable</small>}
              </div>
            )}
          </div>

          <div className="bw-custom-right">
            <div className="bw-custom-scroll">
              <div className="bw-custom-body">
                <div className="bw-custom-header">
                  <div className="bw-custom-title-block">
                    <span className="product-view-category">{item.category || "Menu"}{mode === "preview" ? " · CUSTOMER PREVIEW" : ""}</span>
                    <h2 id="product-view-title">{item.name}</h2>
                    {(groups.length > 0 || (item.rating && item.rating.reviewCount > 0)) && (
                      <div className="bw-cust-badges">
                        {groups.length > 0 && (
                          <span className="bw-chip bw-chip--customizable">
                            <Sparkles size={11} aria-hidden="true" /> Customizable
                          </span>
                        )}
                        {item.rating && item.rating.reviewCount > 0 && (
                          <span className="bw-chip bw-chip--rating">
                            <Star size={11} fill="currentColor" aria-hidden="true" />
                            {item.rating.averageRating.toFixed(1)} ({item.rating.reviewCount})
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="bw-custom-header-price">
                    <strong>{price(hasHeaderDiscount ? basePriceBreakdown.finalPriceCents : item.price, menu.restaurant.catalogPreview)}</strong>
                    {hasHeaderDiscount ? (
                      <small className="bw-custom-header-discount-meta">
                        <s>{price(item.price, menu.restaurant.catalogPreview)}</s>
                        {(item.discountPercent ?? 0) > 0 && (
                          <span className="bw-custom-discount-tag">{formatConfiguredDiscountPercent(item.discountPercent)}</span>
                        )}
                      </small>
                    ) : (
                      <small>Base price</small>
                    )}
                  </div>
                </div>

                {mode !== "preview" && (
                  <Link
                    className="bw-custom-restaurant-link"
                    href={`/restaurants/${encodeURIComponent(menu.restaurant.id)}`}
                    aria-label={`Open ${menu.restaurant.name} restaurant`}
                  >
                    <span className="bw-custom-restaurant-avatar">
                      {restaurantLogoUrl && !failedRestaurantLogo
                        ? <img src={restaurantLogoUrl} alt="" onError={() => setFailedRestaurantLogo(true)} />
                        : menu.restaurant.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="bw-custom-restaurant-name">By {menu.restaurant.name}</span>
                    <BadgeCheck size={14} className="bw-custom-verified-icon" aria-hidden="true" />
                  </Link>
                )}

                <p className="bw-custom-desc">{item.description || "Prepared fresh to order."}</p>

                {(item.spiceLevel && item.spiceLevel !== "NONE") || (item.dietaryTags?.length ?? 0) > 0 || (item.allergens?.length ?? 0) > 0 ? (
                  <div className="bw-custom-meta-line">
                    {item.spiceLevel && item.spiceLevel !== "NONE" && (
                      <span className="bw-custom-pill-tag"><span aria-hidden="true">🌶️</span> Spice: <strong>{item.spiceLevel}</strong></span>
                    )}
                    {(item.dietaryTags?.length ?? 0) > 0 && (
                      <span className="bw-custom-pill-tag">Dietary: <strong>{item.dietaryTags!.join(", ")}</strong></span>
                    )}
                    {(item.allergens?.length ?? 0) > 0 && (
                      <span className="bw-custom-pill-tag">Allergens: <strong>{item.allergens!.join(", ")}</strong></span>
                    )}
                  </div>
                ) : null}

            {item.activeDeal && (
              <p className="product-view-deal">
                <strong>
                  {item.activeDeal.discountType === "BUY_ONE_GET_ONE"
                    ? "BUY 1 GET 1"
                    : item.activeDeal.discountType === "PERCENT"
                      ? `${item.activeDeal.discountValue}% OFF`
                      : `${price(item.activeDeal.discountValue)} OFF`}
                </strong>{" "}
                {item.activeDeal.title}
              </p>
            )}

            {groups.map((group) => {
              const selected = selectedByGroup[group.id] ?? [];
              const issue = validationAttempted ? validationIssues[group.id] : undefined;
              const minReq = group.isRequired ? Math.max(1, group.minSelections) : group.minSelections;
              const ruleLabel = group.selectionType === "SINGLE"
                ? group.isRequired ? "Select 1 (Required)" : "Select up to 1 (Optional)"
                : minReq > 0
                  ? `Select ${minReq}–${group.maxSelections}`
                  : `Optional · Up to ${group.maxSelections}`;

              return (
                <section
                  key={group.id}
                  className={`bw-custom-group${issue ? " is-invalid" : ""}`}
                  aria-labelledby={`group-heading-${group.id}`}
                >
                  <div className="bw-custom-group-head">
                    <div>
                      <h3 id={`group-heading-${group.id}`}>
                        {group.name}
                        <span className={`bw-chip ${group.isRequired || minReq > 0 ? "bw-chip--required" : "bw-chip--optional"}`}>
                          {group.isRequired || minReq > 0 ? "Required" : "Optional"}
                        </span>
                        <span className="bw-chip bw-chip--optional">{formatCustomizationCategory(group.categoryType)}</span>
                      </h3>
                      {group.description && <p>{group.description}</p>}
                    </div>
                    <span className="bw-custom-group-rule">
                      {ruleLabel}{selected.length > 0 ? ` · ${selected.length} selected` : ""}
                    </span>
                  </div>

                  <div className="bw-custom-options" role={group.selectionType === "SINGLE" ? "radiogroup" : "group"} aria-labelledby={`group-heading-${group.id}`}>
                    {group.options.map((option) => {
                      const isSelected = selected.includes(option.id);
                      const disabled = !option.isAvailable;
                      return (
                        <label
                          key={option.id}
                          className={`bw-custom-option${isSelected ? " is-selected" : ""}${disabled ? " is-disabled" : ""}`}
                        >
                          <span className="bw-custom-option-left">
                            <input
                              type={group.selectionType === "SINGLE" ? "radio" : "checkbox"}
                              name={group.selectionType === "SINGLE" ? `custom-group-${group.id}` : `custom-opt-${option.id}`}
                              checked={isSelected}
                              disabled={disabled}
                              onChange={() => {
                                if (group.selectionType === "SINGLE") selectSingleOption(group.id, option.id);
                                else toggleMultiOption(group, option.id);
                              }}
                            />
                            <span>
                              <span className="bw-custom-option-name">{option.name}</span>
                              {option.description && <span className="bw-custom-option-desc">{option.description}</span>}
                            </span>
                          </span>
                          {disabled ? (
                            <span className="bw-custom-option-oos">Out of stock</span>
                          ) : (
                            <span className={`bw-custom-option-price${option.priceCents === 0 ? " is-free" : ""}`}>
                              {option.priceCents === 0 ? "Free" : `+${price(option.priceCents, menu.restaurant.catalogPreview)}`}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                  {issue && <p className="bw-custom-validation-msg" role="alert">{issue}</p>}
                </section>
              );
            })}

            {groups.length === 0 && (item.addons ?? []).length > 0 && (
              <div className="bw-custom-meta-line">
                <span>
                  <strong>Restaurant listed extras:</strong>{" "}
                  {(item.addons ?? []).map((a) => `${a.name} (+${price(a.priceCents, menu.restaurant.catalogPreview)})`).join(", ")}
                </span>
              </div>
            )}

            <div className="bw-custom-instructions">
              <label>
                Special instructions (optional)
                <textarea
                  maxLength={300}
                  value={specialInstructions}
                  onChange={(e) => {
                    setAdded(false);
                    setSpecialInstructions(e.target.value);
                  }}
                  placeholder="e.g., Sauce on the side, light ice, allergy note…"
                />
              </label>
            </div>

            <section className="bw-custom-breakdown" aria-label="Item price breakdown">
              <button
                type="button"
                className="bw-custom-breakdown-toggle"
                aria-expanded={breakdownOpen}
                onClick={() => setBreakdownOpen((open) => !open)}
              >
                <span className="bw-custom-breakdown-label">
                  {breakdownOpen ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                  <span>Price breakdown</span>
                </span>
                <strong>{price(totalPriceForQuantity, menu.restaurant.catalogPreview)}</strong>
              </button>
              {breakdownOpen && (
                <div className="bw-custom-breakdown-details">
                  <div className="bw-custom-breakdown-row">
                    <span>Base price</span>
                    <strong>{price(item.price, menu.restaurant.catalogPreview)}</strong>
                  </div>
                  {selectedOptionObjects.map(({ group, option }) => (
                    <div className="bw-custom-breakdown-row" key={`${group.id}:${option.id}`}>
                      <span>{group.name}: {option.name}</span>
                      <strong>{option.priceCents === 0 ? "Free (+$0.00)" : `+${price(option.priceCents, menu.restaurant.catalogPreview)}`}</strong>
                    </div>
                  ))}
                  {priceBreakdown.itemDiscountCents > 0 && (
                    <div className="bw-custom-breakdown-row">
                      <span>Configured discount ({formatConfiguredDiscountPercent(item.discountPercent)})</span>
                      <strong>−{price(priceBreakdown.itemDiscountCents, menu.restaurant.catalogPreview)}</strong>
                    </div>
                  )}
                  <div className="bw-custom-breakdown-row is-total">
                    <span>Unit total</span>
                    <strong>{price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)}</strong>
                  </div>
                  <div className="bw-custom-breakdown-row">
                    <span>Item total ({quantity} × {price(priceBreakdown.finalPriceCents, menu.restaurant.catalogPreview)})</span>
                    <strong>{price(totalPriceForQuantity, menu.restaurant.catalogPreview)}</strong>
                  </div>
                </div>
              )}
            </section>

            {error && <p className="bw-custom-validation-msg" role="alert">{error}</p>}
            {notice && <p className="product-view-notice" role="status">{notice}</p>}
          </div>
        </div>

        <div className="bw-custom-footer">
          {user || mode === "preview" ? (
            <>
              <div className="bw-custom-qty" aria-label="Quantity">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  disabled={quantity <= 1 || adding}
                  onClick={() => { setAdded(false); setQuantity((q) => Math.max(1, q - 1)); }}
                >−</button>
                <output aria-live="polite">{quantity}</output>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={quantity >= 100 || adding}
                  onClick={() => { setAdded(false); setQuantity((q) => Math.min(100, q + 1)); }}
                >+</button>
              </div>
              {added && mode === "add" ? (
                <Link className="bw-custom-add-btn is-added" href="/cart" onClick={onClose}>
                  <span className="bw-custom-add-btn-label">
                    <Check size={16} aria-hidden="true" />
                    <span>View cart</span>
                  </span>
                  <span className="bw-custom-add-btn-price">
                    {price(totalPriceForQuantity, menu.restaurant.catalogPreview)} →
                  </span>
                </Link>
              ) : (
                <button
                  type="button"
                  className="bw-custom-add-btn"
                  disabled={!canOrder || adding}
                  onClick={() => void submitAction()}
                >
                  <span className="bw-custom-add-btn-label">
                    {adding && <BiteWayLoading variant="button" message="Saving item" />}
                    {!canOrder
                      ? "Unavailable"
                      : adding
                        ? "Saving…"
                        : mode === "edit"
                          ? "Update cart item"
                          : mode === "preview"
                            ? "Validate Preview"
                            : "Add to cart"}
                  </span>
                  <span className="bw-custom-add-btn-price">
                    {price(totalPriceForQuantity, menu.restaurant.catalogPreview)}
                  </span>
                </button>
              )}
            </>
          ) : (
            <Link className="bw-custom-add-btn" href="/login">
              <span>Login to customize &amp; add to cart</span>
              <span>{price(totalPriceForQuantity, menu.restaurant.catalogPreview)}</span>
            </Link>
          )}
        </div>
        </div>
        </div>
      </div>
      <CartSwitchConfirmDialog request={cartSwitch.request} onConfirm={cartSwitch.confirm} onCancel={cartSwitch.cancel} />
    </dialog>
  );
}
