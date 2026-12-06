#include "reader.hpp"

#include <iostream>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string_view>

namespace {
using namespace native_ss::reader;

void check(bool condition, const char* expression, int line) {
    if (!condition) {
        throw std::runtime_error("line " + std::to_string(line) + ": " + expression);
    }
}

#define CHECK(expression) check((expression), #expression, __LINE__)

template<class T>
struct ReleaseCom {
    void operator()(T* provider) const { provider->Release(); }
};

template<class T>
using ComPtr = std::unique_ptr<T, ReleaseCom<T>>;

Item item(int runtimeId, std::string id, std::string role) {
    Item result{};
    result.runtimeId = runtimeId;
    result.id = std::move(id);
    result.role = std::move(role);
    result.name = L"Reader control";
    return result;
}

std::shared_ptr<Surface> make_surface(bool indexed = true) {
    auto tree = std::make_shared<Tree>();
    // These tests exercise methods that only check HWND presence.
    tree->window = reinterpret_cast<HWND>(INT_PTR{1});
    tree->revision = 42;
    tree->items = {
        item(90, "button", "button"), item(7, "checkbox", "checkbox"),
        item(48, "slider", "slider"), item(13, "disabled", "slider"),
        item(25, "label", "text")
    };
    tree->items[1].checked = true;
    auto& slider = tree->items[2];
    slider.value = 8;
    slider.minimum = 2;
    slider.maximum = 12;
    slider.smallChange = 1;
    slider.largeChange = 4;
    tree->items[3].disabled = true;
    if (indexed) tree->rebuild_index();
    auto surface = std::make_shared<Surface>();
    surface->current = std::move(tree);
    return surface;
}

void runtime_id_lookup() {
    Tree tree;
    for (int i = 0; i < 1000; ++i) {
        tree.items.push_back(item(3000 - 3 * i, "item", "button"));
    }

    const auto checkLookup = [&] {
        for (size_t i = 0; i < 1000; ++i) {
            CHECK(find_index(tree, 3000 - 3 * static_cast<int>(i)) == i);
            CHECK(find(tree, tree.items[i].runtimeId) == &tree.items[i]);
        }
        CHECK(!find_index(tree, 0));
        CHECK(!find_index(tree, 2999));
        CHECK(find(tree, 3001) == nullptr);
    };
    CHECK(tree.indexByRuntimeId.empty());
    checkLookup();
    tree.rebuild_index();
    CHECK(tree.indexByRuntimeId.size() == 1000);
    CHECK(tree.indexByRuntimeId.at(3) == 999);
    checkLookup();

    std::swap(tree.items[0], tree.items[1]);
    tree.items.pop_back();
    tree.rebuild_index();
    CHECK(find_index(tree, 3000) == 1);
    CHECK(find_index(tree, 2997) == 0);
    CHECK(!find_index(tree, 3));
}

void null_out_parameters() {
    auto surface = make_surface();
    Node missing(surface, 999);
    CHECK(missing.get_ToggleState(nullptr) == E_POINTER);
    Node root(surface);
    Node child(surface, 7);
    Node slider(surface, 48);
    for (Node* provider : {&root, &child}) {
        CHECK(provider->QueryInterface(IID_IUnknown, nullptr) == E_POINTER);
        CHECK(provider->get_ProviderOptions(nullptr) == E_POINTER);
        CHECK(provider->GetPatternProvider(UIA_InvokePatternId, nullptr) == E_POINTER);
        CHECK(provider->GetPropertyValue(UIA_NamePropertyId, nullptr) == E_POINTER);
        CHECK(provider->get_HostRawElementProvider(nullptr) == E_POINTER);
        CHECK(provider->Navigate(NavigateDirection_Parent, nullptr) == E_POINTER);
        CHECK(provider->GetRuntimeId(nullptr) == E_POINTER);
        CHECK(provider->get_BoundingRectangle(nullptr) == E_POINTER);
        CHECK(provider->GetEmbeddedFragmentRoots(nullptr) == E_POINTER);
        CHECK(provider->get_FragmentRoot(nullptr) == E_POINTER);
    }

    IRawElementProviderFragmentRoot& fragmentRoot = root;
    CHECK(fragmentRoot.ElementProviderFromPoint(0, 0, nullptr) == E_POINTER);
    CHECK(fragmentRoot.GetFocus(nullptr) == E_POINTER);

    IRangeValueProvider& range = slider;
    CHECK(range.get_Value(nullptr) == E_POINTER);
    CHECK(range.get_Minimum(nullptr) == E_POINTER);
    CHECK(range.get_Maximum(nullptr) == E_POINTER);
    CHECK(range.get_SmallChange(nullptr) == E_POINTER);
    CHECK(range.get_LargeChange(nullptr) == E_POINTER);
    CHECK(range.get_IsReadOnly(nullptr) == E_POINTER);
    IToggleProvider& toggle = child;
    CHECK(toggle.get_ToggleState(nullptr) == E_POINTER);
}

void check_runtime_id(IRawElementProviderFragment& provider, int expectedKey) {
    SAFEARRAY* raw = nullptr;
    CHECK(provider.GetRuntimeId(&raw) == S_OK);
    std::unique_ptr<SAFEARRAY, decltype(&SafeArrayDestroy)> id(raw, SafeArrayDestroy);
    if (!expectedKey) {
        CHECK(!id);
        return;
    }
    CHECK(id != nullptr);
    CHECK(SafeArrayGetDim(id.get()) == 1);
    LONG lower = -1, upper = -1;
    CHECK(SafeArrayGetLBound(id.get(), 1, &lower) == S_OK && lower == 0);
    CHECK(SafeArrayGetUBound(id.get(), 1, &upper) == S_OK && upper == 1);
    VARTYPE type = VT_EMPTY;
    CHECK(SafeArrayGetVartype(id.get(), &type) == S_OK && type == VT_I4);
    LONG prefix = 0, key = 0;
    CHECK(SafeArrayGetElement(id.get(), &lower, &prefix) == S_OK);
    CHECK(SafeArrayGetElement(id.get(), &upper, &key) == S_OK);
    CHECK(prefix == UiaAppendRuntimeId && key == expectedKey);
}

void check_navigation(Node& from, NavigateDirection direction, std::optional<int> expectedKey) {
    IRawElementProviderFragment* raw = nullptr;
    CHECK(from.Navigate(direction, &raw) == S_OK);
    ComPtr<IRawElementProviderFragment> target(raw);
    CHECK(static_cast<bool>(target) == expectedKey.has_value());
    if (target) check_runtime_id(*target, *expectedKey);
}

void navigation_and_runtime_ids() {
    auto surface = make_surface();
    Node root(surface), first(surface, 90), second(surface, 7), last(surface, 25);
    check_runtime_id(root, 0);
    check_runtime_id(second, 7);
    check_navigation(root, NavigateDirection_FirstChild, 90);
    check_navigation(root, NavigateDirection_LastChild, 25);
    check_navigation(root, NavigateDirection_Parent, std::nullopt);
    check_navigation(second, NavigateDirection_Parent, 0);
    check_navigation(second, NavigateDirection_NextSibling, 48);
    check_navigation(second, NavigateDirection_PreviousSibling, 90);
    check_navigation(first, NavigateDirection_PreviousSibling, std::nullopt);
    check_navigation(last, NavigateDirection_NextSibling, std::nullopt);
    check_navigation(second, NavigateDirection_FirstChild, std::nullopt);
    Node missing(surface, 999);
    IRawElementProviderFragment* raw = nullptr;
    CHECK(missing.Navigate(NavigateDirection_NextSibling, &raw) == UIA_E_ELEMENTNOTAVAILABLE);
    CHECK(raw == nullptr);

    Node unindexed(make_surface(false), 7);
    check_navigation(unindexed, NavigateDirection_NextSibling, 48);
    check_navigation(unindexed, NavigateDirection_PreviousSibling, 90);
}

void properties_and_patterns() {
    auto surface = make_surface();
    Node checkbox(surface, 7), slider(surface, 48), label(surface, 25);
    VARIANT value{};
    CHECK(checkbox.GetPropertyValue(UIA_NamePropertyId, &value) == S_OK);
    CHECK(value.vt == VT_BSTR && value.bstrVal != nullptr);
    CHECK(std::wstring_view(value.bstrVal) == L"Reader control");
    CHECK(VariantClear(&value) == S_OK);
    CHECK(checkbox.GetPropertyValue(UIA_ItemStatusPropertyId, &value) == S_OK);
    CHECK(value.vt == VT_BSTR && value.bstrVal != nullptr && SysStringLen(value.bstrVal) > 0);
    CHECK(VariantClear(&value) == S_OK);
    CHECK(slider.GetPropertyValue(UIA_ItemStatusPropertyId, &value) == S_OK);
    CHECK(value.vt == VT_EMPTY);

    IUnknown* raw = nullptr;
    CHECK(checkbox.GetPatternProvider(UIA_TogglePatternId, &raw) == S_OK);
    ComPtr<IUnknown> toggle(raw);
    CHECK(toggle != nullptr);
    CHECK(slider.GetPatternProvider(UIA_RangeValuePatternId, &raw) == S_OK);
    ComPtr<IUnknown> range(raw);
    CHECK(range != nullptr);
    CHECK(label.GetPatternProvider(UIA_InvokePatternId, &raw) == S_OK);
    CHECK(raw == nullptr);

    ToggleState state = ToggleState_Off;
    CHECK(checkbox.get_ToggleState(&state) == S_OK && state == ToggleState_On);
    double number = 0;
    CHECK(slider.get_Value(&number) == S_OK && number == 8);
    CHECK(slider.get_Minimum(&number) == S_OK && number == 2);
    CHECK(slider.get_Maximum(&number) == S_OK && number == 12);
    CHECK(slider.get_SmallChange(&number) == S_OK && number == 1);
    CHECK(slider.get_LargeChange(&number) == S_OK && number == 4);
    BOOL readOnly = TRUE;
    CHECK(slider.get_IsReadOnly(&readOnly) == S_OK && readOnly == FALSE);
}

void actions_and_validation() {
    auto surface = make_surface();
    Node button(surface, 90), checkbox(surface, 7), slider(surface, 48);
    Node disabled(surface, 13), label(surface, 25), missing(surface, 999);
    CHECK(button.Invoke() == S_OK);
    CHECK(checkbox.Toggle() == S_OK);
    CHECK(slider.SetValue(10.5) == S_OK);
    CHECK(slider.SetValue(2) == S_OK);
    CHECK(slider.SetValue(12) == S_OK);
    CHECK(slider.SetValue(std::numeric_limits<double>::quiet_NaN()) == E_INVALIDARG);
    CHECK(slider.SetValue(std::numeric_limits<double>::infinity()) == E_INVALIDARG);
    CHECK(slider.SetValue(1) == E_INVALIDARG);
    CHECK(slider.SetValue(13) == E_INVALIDARG);
    CHECK(button.SetValue(5) == E_INVALIDARG);
    CHECK(disabled.SetValue(5) == UIA_E_ELEMENTNOTENABLED);
    CHECK(disabled.Invoke() == UIA_E_ELEMENTNOTENABLED);
    CHECK(disabled.Toggle() == UIA_E_ELEMENTNOTENABLED);
    CHECK(label.Invoke() == UIA_E_ELEMENTNOTENABLED);
    CHECK(label.Toggle() == UIA_E_ELEMENTNOTENABLED);
    CHECK(label.SetValue(5) == UIA_E_ELEMENTNOTENABLED);
    CHECK(missing.Invoke() == UIA_E_ELEMENTNOTAVAILABLE);
    const std::deque<Json> expected{
        {{"id", "button"}, {"kind", "invoke"}, {"revision", 42}, {"serial", 1}},
        {{"id", "checkbox"}, {"kind", "invoke"}, {"revision", 42}, {"serial", 2}},
        {{"id", "slider"}, {"kind", "setValue"}, {"revision", 42}, {"serial", 3}, {"value", 10.5}},
        {{"id", "slider"}, {"kind", "setValue"}, {"revision", 42}, {"serial", 4}, {"value", 2}},
        {{"id", "slider"}, {"kind", "setValue"}, {"revision", 42}, {"serial", 5}, {"value", 12}}
    };
    CHECK(surface->actions == expected);
}

void bounded_queue() {
    auto surface = make_surface();
    Node button(surface, 90), slider(surface, 48), checkbox(surface, 7);
    for (int i = 0; i < 256; ++i) CHECK(button.Invoke() == S_OK);
    CHECK(button.Invoke() == HRESULT_FROM_WIN32(ERROR_BUSY));
    CHECK(slider.SetValue(6) == HRESULT_FROM_WIN32(ERROR_BUSY));
    CHECK(checkbox.Toggle() == HRESULT_FROM_WIN32(ERROR_BUSY));
    CHECK(surface->actions.size() == 256);
    for (size_t i = 0; i < 256; ++i) CHECK(surface->actions[i].at("serial") == i + 1);
    surface->actions.pop_front();
    CHECK(checkbox.Toggle() == S_OK);
    CHECK(surface->actions.size() == 256);
    CHECK(surface->actions.front().at("serial") == 2);
    CHECK(surface->actions.back().at("serial") == 257);
    CHECK(surface->actions.back().at("id") == "checkbox");
}

void interface_availability() {
    auto surface = make_surface();
    Node root(surface), child(surface, 7);
    const struct {
        IID iid;
        bool root;
        bool child;
    } cases[] = {
        {IID_IUnknown, true, true},
        {__uuidof(IRawElementProviderSimple), true, true},
        {__uuidof(IRawElementProviderFragment), true, true},
        {__uuidof(IRawElementProviderFragmentRoot), true, false},
        {__uuidof(IInvokeProvider), false, true},
        {__uuidof(IToggleProvider), false, true},
        {__uuidof(IRangeValueProvider), false, true},
        {__uuidof(IDispatch), false, false},
    };
    for (const auto& entry : cases) {
        for (bool onRoot : {true, false}) {
            Node& provider = onRoot ? root : child;
            bool available = onRoot ? entry.root : entry.child;
            void* out = &provider;
            CHECK(provider.QueryInterface(entry.iid, &out) == (available ? S_OK : E_NOINTERFACE));
            CHECK((out != nullptr) == available);
            if (available) {
                CHECK(provider.Release() == 1);
            }
        }
    }
}

void reference_lifetime() {
    auto surface = std::make_shared<Surface>();
    std::weak_ptr<Surface> weak = surface;
    auto* child = new Node(std::move(surface), 7);
    CHECK(child->AddRef() == 2);
    void* out = nullptr;
    CHECK(child->QueryInterface(__uuidof(IToggleProvider), &out) == S_OK);
    auto* toggle = static_cast<IToggleProvider*>(out);
    CHECK(child->Release() == 2);
    CHECK(child->Release() == 1);
    CHECK(!weak.expired());
    CHECK(toggle->Release() == 0);
    CHECK(weak.expired());
}
}

int main() {
    const struct {
        const char* name;
        void (*run)();
    } tests[] = {
        {"runtime ID lookup", runtime_id_lookup},
        {"null out parameters", null_out_parameters},
        {"navigation and runtime IDs", navigation_and_runtime_ids},
        {"properties and patterns", properties_and_patterns},
        {"actions and validation", actions_and_validation},
        {"bounded queue", bounded_queue},
        {"interface availability", interface_availability},
        {"reference lifetime", reference_lifetime},
    };
    int failures = 0;
    for (const auto& test : tests) {
        try {
            test.run();
            std::cout << "PASS " << test.name << '\n';
        } catch (const std::exception& error) {
            std::cerr << "FAIL " << test.name << " (" << error.what() << ")\n";
            ++failures;
        }
    }
    return failures != 0;
}
